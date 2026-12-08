import type {
  EvidenceItem,
  ExpiryAnalysis,
  ExpiryChain,
  IndexDaily,
  LevelType,
  OptionChainSnapshot,
  PriceLevel,
  SessionAnalysis,
  SideQuote,
  StrikeAnalysis,
} from "@/lib/types";
import { floorPivots } from "./pivots";

export const MODEL_VERSION = "seller-engine/1.1";

/**
 * Seller-position identification + support/resistance engine.
 *
 * Methodology (all signals are INFERENCES from observable data — OI, ΔOI,
 * volume, price — never claimed as directly observable seller identities):
 *
 *  1. Strike-level OI concentration identifies where capital is committed.
 *  2. ΔOI combined with the day's price change classifies activity:
 *       OI up  + price down  (CE)  → writers confident price stays below
 *       OI up  + price up    (PE)  → writers confident price stays above
 *       OI down + price up   (CE)  → short covering (level weakening)
 *       OI down + price down (PE)  → put writers exiting (level weakening)
 *  3. Zones are clustered from scored candidate strikes; confidence is an
 *     explicit weighted sum of independent signals, capped and reduced when
 *     data quality is poor.
 *  4. Classic floor pivots act as an independent cross-check; agreement adds
 *     evidence, disagreement is reported as a limitation.
 */

// ---------------------------------------------------------------------------
// Per-expiry descriptive analysis
// ---------------------------------------------------------------------------

function hhi(shares: number[]): number {
  return shares.reduce((acc, s) => acc + s * s, 0); // 0..1, higher = more concentrated
}

/**
 * Activity classification.
 *
 * OI up/down alone cannot prove who initiated (buyer or seller) — it is an
 * inference. Rule: OI↑ at a strike the market did NOT move sharply toward is
 * labelled "writing" (inferred sellers, structurally dominant at OTM strikes);
 * OI↑ while price moved ≥0.4% toward the strike is labelled "accumulation"
 * (buyers plausibly dominant); OI↓ is "covering" when price moved toward the
 * strike (writers exiting under pressure), else "unwinding".
 */
function classifyActivity(
  side: "CE" | "PE",
  changeInOi: number,
  threshold: number,
  priceChangePct: number
): StrikeAnalysis["activity"] {
  const toward = side === "PE" ? priceChangePct <= -0.4 : priceChangePct >= 0.4;
  if (changeInOi >= threshold) return toward ? "accumulation" : "writing";
  if (changeInOi <= -threshold) return toward ? "covering" : "unwinding";
  return "quiet";
}

export function analyzeExpiry(
  chain: ExpiryChain,
  priceChangePct: number
): ExpiryAnalysis {
  const totalCeOI = chain.rows.reduce((a, r) => a + (r.ce?.oi ?? 0), 0);
  const totalPeOI = chain.rows.reduce((a, r) => a + (r.pe?.oi ?? 0), 0);

  const strikes: StrikeAnalysis[] = chain.rows
    .filter((r) => r.ce || r.pe)
    .map((r) => {
      const side: "CE" | "PE" = (r.pe?.oi ?? 0) >= (r.ce?.oi ?? 0) ? "PE" : "CE";
      const q: SideQuote | null = side === "PE" ? r.pe : r.ce;
      const totalSide = side === "PE" ? totalPeOI : totalCeOI;
      const oi = q?.oi ?? 0;
      const threshold = Math.max(0.02 * totalSide, 50_000);
      return {
        strike: r.strike,
        side,
        oi,
        oiSharePct: totalSide > 0 ? (oi / totalSide) * 100 : 0,
        changeInOi: q?.changeInOi ?? 0,
        priceChangePct,
        activity: classifyActivity(side, q?.changeInOi ?? 0, threshold, priceChangePct),
        volume: q?.volume ?? 0,
      };
    });

  return {
    expiry: chain.expiry,
    isWeekly: chain.isWeekly,
    totalCeOI,
    totalPeOI,
    pcrOi: totalCeOI > 0 ? totalPeOI / totalCeOI : 0,
    hhiCe: hhi(chain.rows.map((r) => (totalCeOI > 0 ? (r.ce?.oi ?? 0) / totalCeOI : 0))),
    hhiPe: hhi(chain.rows.map((r) => (totalPeOI > 0 ? (r.pe?.oi ?? 0) / totalPeOI : 0))),
    strikes,
  };
}

// ---------------------------------------------------------------------------
// Level generation
// ---------------------------------------------------------------------------

interface Candidate {
  strike: number;
  score: number;
  evidence: EvidenceItem[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function fmtOI(oi: number): string {
  if (oi >= 1e7) return `${(oi / 1e7).toFixed(1)}M`;
  if (oi >= 1e5) return `${(oi / 1e5).toFixed(1)}L`;
  return `${Math.round(oi / 1000)}K`;
}

function scoreStrikes(
  chain: ExpiryChain,
  side: "CE" | "PE",
  spot: number,
  priceChangePct: number,
  allChains: ExpiryChain[],
  hasChangeInOi: boolean,
  pivots: { s1: number; s2: number; r1: number; r2: number } | null
): Candidate[] {
  const totalSide = chain.rows.reduce((a, r) => a + (side === "CE" ? r.ce?.oi ?? 0 : r.pe?.oi ?? 0), 0);
  if (totalSide <= 0) return [];

  const ois = chain.rows.map((r) => (side === "CE" ? r.ce?.oi ?? 0 : r.pe?.oi ?? 0));
  const maxOi = Math.max(...ois, 1);
  const volumes = chain.rows.map((r) => (side === "CE" ? r.ce?.volume ?? 0 : r.pe?.volume ?? 0));
  const medianVolume = [...volumes].sort((a, b) => a - b)[Math.floor(volumes.length / 2)] ?? 0;

  const sidePivots = side === "PE" ? [pivots?.s1, pivots?.s2] : [pivots?.r1, pivots?.r2];

  const candidates: Candidate[] = [];

  for (const row of chain.rows) {
    const q = side === "CE" ? row.ce : row.pe;
    if (!q || q.oi <= 0) continue;

    const oiShare = q.oi / totalSide;
    if (oiShare < 0.03) continue; // ignore noise strikes

    const distancePct = ((row.strike - spot) / spot) * 100;
    // Supports below spot, resistances above. Allow slight overlap (ATM walls).
    if (side === "PE" && distancePct > 1.0) continue;
    if (side === "CE" && distancePct < -1.0) continue;

    const evidence: EvidenceItem[] = [];
    let score = 0;

    // 1. OI concentration (up to 40)
    const conc = (q.oi / maxOi) * 40;
    score += conc;
    evidence.push({
      kind: "oi-wall",
      side,
      detail: `${side} OI ${fmtOI(q.oi)} at ${row.strike.toLocaleString("en-IN")} (${(oiShare * 100).toFixed(1)}% of total ${side} OI)`,
      weight: round2(conc / 100),
    });

    // 2. Writing / unwinding via ΔOI (up to 25)
    if (hasChangeInOi) {
      const totalChange = chain.rows.reduce(
        (a, r) => a + Math.abs(side === "CE" ? r.ce?.changeInOi ?? 0 : r.pe?.changeInOi ?? 0),
        0
      );
      const changeShare = totalChange > 0 ? Math.abs(q.changeInOi) / totalChange : 0;
      const toward = side === "PE" ? priceChangePct <= -0.4 : priceChangePct >= 0.4;
      const isWriting = q.changeInOi > 0 && !toward;
      const isCovering = q.changeInOi < 0 && toward;
      if (isWriting) {
        const w = 10 + changeShare * 15;
        score += w;
        evidence.push({
          kind: "writing",
          side,
          detail: `Fresh ${side} writing: ΔOI +${fmtOI(q.changeInOi)} on a ${priceChangePct <= 0 ? "flat/down" : "flat/up"} day — sellers defending ${row.strike.toLocaleString("en-IN")}`,
          weight: round2(w / 100),
        });
      } else if (isCovering) {
        score -= 8;
        evidence.push({
          kind: "unwinding",
          side,
          detail: `${side} short covering (ΔOI ${fmtOI(q.changeInOi)}) — existing sellers are exiting`,
          weight: -0.08,
        });
      } else if (q.changeInOi < 0) {
        score -= 4;
        evidence.push({
          kind: "unwinding",
          side,
          detail: `${side} OI declining by ${fmtOI(Math.abs(q.changeInOi))} — position being reduced`,
          weight: -0.04,
        });
      }
    }

    // 3. Multi-expiry corroboration (up to 20)
    const corroborating = allChains.filter(
      (c) =>
        c.expiry !== chain.expiry &&
        c.rows.some(
          (r) =>
            Math.abs(r.strike - row.strike) / spot < 0.002 &&
            ((side === "CE" ? r.ce?.oi ?? 0 : r.pe?.oi ?? 0) / Math.max(1, c.rows.reduce((a, x) => a + (side === "CE" ? x.ce?.oi ?? 0 : x.pe?.oi ?? 0), 0))) > 0.05
        )
    );
    if (corroborating.length > 0) {
      const w = Math.min(20, 10 + corroborating.length * 5);
      score += w;
      evidence.push({
        kind: "multi-expiry",
        side,
        detail: `Same-strike ${side} positioning also present at ${corroborating.map((c) => c.expiry).join(", ")} — not a single-expiry artefact`,
        weight: round2(w / 100),
      });
    }

    // 4. Volume confirmation (up to 8)
    if (medianVolume > 0 && q.volume > medianVolume * 3) {
      score += 8;
      evidence.push({
        kind: "volume-confirmation",
        side,
        detail: `Volume ${fmtOI(q.volume)} is ${(q.volume / medianVolume).toFixed(1)}× the chain median — actively traded strike`,
        weight: 0.08,
      });
    }

    // 5. Pivot agreement (up to 12)
    if (pivots) {
      const near = sidePivots.find((p) => p != null && Math.abs(p - row.strike) / spot < 0.0025);
      if (near != null) {
        score += 12;
        evidence.push({
          kind: "pivot-agreement",
          side,
          detail: `Independent pivot level (${near.toFixed(2)}) sits within 0.25% of this strike — two methods agree`,
          weight: 0.12,
        });
      }
    }

    // Distance shaping (not evidence — a prior): prefer 0.2%–2.5% from spot.
    const absDist = Math.abs(distancePct);
    if (absDist < 0.15 || absDist > 3.0) score *= 0.6;
    else if (absDist > 2.5) score *= 0.8;

    candidates.push({ strike: row.strike, score: Math.max(0, score), evidence });
  }

  return candidates.sort((a, b) => b.score - a.score);
}

function clusterCandidates(candidates: Candidate[], spot: number, maxResults: number): PriceLevel[] {
  const levels: PriceLevel[] = [];
  const used = new Set<number>();

  for (const c of candidates) {
    if (levels.length >= maxResults) break;
    if (used.has(c.strike)) continue;

    // Cluster nearby strikes (0.35% band), merge evidence.
    const band = spot * 0.0035;
    const cluster = candidates.filter((x) => !used.has(x.strike) && Math.abs(x.strike - c.strike) <= band);
    cluster.forEach((x) => used.add(x.strike));

    const weightSum = cluster.reduce((a, x) => a + x.score, 0) || 1;
    const price = cluster.reduce((a, x) => a + x.strike * x.score, 0) / weightSum;
    const lo = Math.min(...cluster.map((x) => x.strike));
    const hi = Math.max(...cluster.map((x) => x.strike));
    const evidence = cluster
      .flatMap((x) => x.evidence)
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 6);

    const maxScore = Math.max(...cluster.map((x) => x.score));
    const avgScore = cluster.reduce((a, x) => a + x.score, 0) / cluster.length;
    const confidence = Math.min(95, Math.round(maxScore * 0.75 + avgScore * 0.25 + (cluster.length - 1) * 3));

    levels.push({
      type: "support",
      price: round2(price),
      zoneLow: lo,
      zoneHigh: hi,
      strength: confidence >= 62 ? "strong" : "weak",
      confidence,
      evidence,
      distancePct: round2(((price - spot) / spot) * 100),
    });
  }

  return levels;
}

// ---------------------------------------------------------------------------
// Session-level analysis
// ---------------------------------------------------------------------------

export interface AnalyzeInput {
  snapshot: OptionChainSnapshot;
  daily: IndexDaily | null;
  /** Expiry to focus on; defaults to nearest. */
  expiry?: string;
  nextSession: { date: string; verified: boolean } | null;
}

export function analyzeSession(input: AnalyzeInput): SessionAnalysis {
  const { snapshot, daily } = input;
  const spot = snapshot.spot;
  const priceChangePct = snapshot.spotChange ?? 0;
  const limitations: string[] = [];

  const chains = [...snapshot.chains].sort((a, b) => a.expiry.localeCompare(b.expiry));
  if (chains.length === 0) {
    throw new Error("No expiry chains in snapshot — cannot analyse.");
  }

  const selectedExpiry =
    input.expiry && chains.some((c) => c.expiry === input.expiry)
      ? input.expiry
      : chains[0].expiry;

  const expiries = chains.map((c) => analyzeExpiry(c, priceChangePct));
  const selectedChain = chains.find((c) => c.expiry === selectedExpiry)!;

  const hasChangeInOi = selectedChain.rows.some((r) => (r.ce?.changeInOi ?? 0) !== 0 || (r.pe?.changeInOi ?? 0) !== 0);
  if (!hasChangeInOi) {
    limitations.push("ΔOI (change in open interest) is unavailable from this source — writing/unwinding signals are disabled and confidence is reduced.");
  }

  const pivots = daily?.prevBar ? floorPivots(daily.prevBar) : null;
  if (!pivots) {
    limitations.push("Previous session OHLC unavailable — pivot cross-check skipped.");
  }

  const supportCandidates = scoreStrikes(selectedChain, "PE", spot, priceChangePct, chains, hasChangeInOi, pivots);
  const resistanceCandidates = scoreStrikes(selectedChain, "CE", spot, priceChangePct, chains, hasChangeInOi, pivots);

  const supports = clusterCandidates(supportCandidates, spot, 3).map((l) => ({ ...l, type: "support" as LevelType }));
  const resistances = clusterCandidates(resistanceCandidates, spot, 3).map((l) => ({ ...l, type: "resistance" as LevelType }));

  // Confidence penalty when only descriptive (single-source) data exists.
  if (snapshot.source === "stooq") {
    limitations.push("Stooq provides index prices only (no option chain) — levels below come from price structure, not seller positioning. Treat as low-confidence.");
    for (const l of [...supports, ...resistances]) l.confidence = Math.min(l.confidence, 40);
  }

  // Breakout / breakdown zones from the outermost high-OI walls.
  const above = resistanceCandidates.filter((c) => c.strike > spot);
  const below = supportCandidates.filter((c) => c.strike < spot);
  const breakZones = [];
  if (above.length > 0 && supports.length + resistances.length > 0) {
    const wall = above[above.length - 1];
    breakZones.push({
      type: "breakout" as const,
      above: wall.strike,
      below: null,
      trigger: `Sustained trade above ${wall.strike.toLocaleString("en-IN")} (outer CE wall) with the ${wall.strike.toLocaleString("en-IN")} writers forced to cover`,
      confidence: Math.min(90, Math.round(wall.score + 20)),
    });
  }
  if (below.length > 0 && supports.length + resistances.length > 0) {
    const wall = below[below.length - 1];
    breakZones.push({
      type: "breakdown" as const,
      above: null,
      below: wall.strike,
      trigger: `Sustained trade below ${wall.strike.toLocaleString("en-IN")} (outer PE wall) — put writers underwater, support flips to resistance`,
      confidence: Math.min(90, Math.round(wall.score + 20)),
    });
  }

  const levels = [...supports, ...resistances].sort((a, b) => b.confidence - a.confidence);

  if (levels.length === 0) {
    limitations.push("No meaningful seller concentrations found — no levels are reported rather than forcing weak numbers.");
  }

  return {
    id: `${snapshot.tradingDate}|${selectedExpiry}`,
    tradingDate: snapshot.tradingDate,
    expiry: selectedExpiry,
    modelVersion: MODEL_VERSION,
    generatedAt: new Date().toISOString(),
    simulated: false,
    spot,
    spotChangePct: snapshot.spotChange != null ? round2(snapshot.spotChange) : null,
    nextSession: input.nextSession,
    expiries,
    levels,
    breakZones,
    limitations,
    evidenceSummary: levels.flatMap((l) => l.evidence.map((e) => ({ ...e, side: l.type === "support" ? ("PE" as const) : ("CE" as const) }))).slice(0, 10),
  };
}
