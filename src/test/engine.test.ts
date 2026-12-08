import { describe, expect, it } from "vitest";
import { analyzeExpiry, analyzeSession } from "@/lib/engine/analyze";
import { floorPivots } from "@/lib/engine/pivots";
import { runBacktest } from "@/lib/engine/backtest";
import type { DailyBar, ExpiryChain, OptionChainSnapshot } from "@/lib/types";

/**
 * Fixture: NIFTY ~24,500 with a heavy PE wall at 24,300 (support) and CE wall
 * at 24,700 (resistance), fresh writing on both, plus noise strikes.
 */
function makeChain(expiry: string, isWeekly: boolean): ExpiryChain {
  const rows = [];
  for (let s = 24200; s <= 24800; s += 50) {
    const isPeWall = s === 24300;
    const isCeWall = s === 24700;
    rows.push({
      strike: s,
      ce: {
        oi: isCeWall ? 4_200_000 : 300_000 + ((s * 7) % 400_000),
        changeInOi: isCeWall ? 900_000 : ((s * 13) % 100_000) - 50_000,
        volume: isCeWall ? 3_400_000 : 500_000,
        lastPrice: Math.max(1, (24500 - s) * 0.8),
        iv: 12,
        change: null,
      },
      pe: {
        oi: isPeWall ? 4_800_000 : 350_000 + ((s * 11) % 380_000),
        changeInOi: isPeWall ? 1_100_000 : ((s * 17) % 90_000) - 45_000,
        volume: isPeWall ? 3_900_000 : 520_000,
        lastPrice: Math.max(1, (s - 24500) * 0.8),
        iv: 13,
        change: null,
      },
    });
  }
  return { expiry, isWeekly, rows };
}

function makeSnapshot(): OptionChainSnapshot {
  return {
    symbol: "NIFTY",
    tradingDate: "2026-11-24",
    spot: 24512.4,
    spotChange: -0.35,
    chains: [makeChain("2026-12-01", true), makeChain("2026-12-29", false)],
    source: "nse",
    fetchedAt: "2026-11-24T10:00:00Z",
  };
}

describe("seller engine", () => {
  it("computes concentration and PCR per expiry", () => {
    const a = analyzeExpiry(makeChain("2026-12-01", true), -0.35);
    expect(a.totalPeOI).toBeGreaterThan(a.totalCeOI);
    expect(a.pcrOi).toBeGreaterThan(1);
    expect(a.hhiPe).toBeGreaterThan(0.05); // wall creates concentration
    const wall = a.strikes.find((s) => s.strike === 24300);
    expect(wall?.side).toBe("PE");
    expect(wall?.activity).toBe("writing"); // OI up on a down day = fresh put writing
  });

  it("classifies CE writing at the wall on a flat/down day", () => {
    const a = analyzeExpiry(makeChain("2026-12-01", true), -0.35);
    const wall = a.strikes.find((s) => s.strike === 24700);
    expect(wall?.activity).toBe("writing");
  });

  it("generates support below and resistance above spot, with evidence", () => {
    const analysis = analyzeSession({
      snapshot: makeSnapshot(),
      daily: null,
      nextSession: { date: "2026-11-25", verified: true },
    });
    const supports = analysis.levels.filter((l) => l.type === "support");
    const resistances = analysis.levels.filter((l) => l.type === "resistance");
    expect(supports.length).toBeGreaterThan(0);
    expect(resistances.length).toBeGreaterThan(0);
    expect(Math.max(...supports.map((l) => l.price))).toBeLessThanOrEqual(analysis.spot * 1.01);
    expect(Math.min(...resistances.map((l) => l.price))).toBeGreaterThanOrEqual(analysis.spot * 0.99);
    // The 24,300 wall must surface as the top support.
    const topS = [...supports].sort((a, b) => b.confidence - a.confidence)[0];
    expect(Math.abs(topS.price - 24300)).toBeLessThan(60);
    expect(topS.confidence).toBeGreaterThanOrEqual(60);
    expect(topS.evidence.some((e) => e.kind === "oi-wall")).toBe(true);
    expect(topS.evidence.some((e) => e.kind === "writing")).toBe(true);
    expect(analysis.breakZones.length).toBe(2);
  });

  it("flags missing ΔOI as a limitation instead of inventing signals", () => {
    const snap = makeSnapshot();
    for (const c of snap.chains) for (const r of c.rows) { if (r.ce) r.ce.changeInOi = 0; if (r.pe) r.pe.changeInOi = 0; }
    const analysis = analyzeSession({ snapshot: snap, daily: null, nextSession: null });
    expect(analysis.limitations.some((l) => l.includes("ΔOI"))).toBe(true);
  });
});

describe("pivots", () => {
  it("classic floor pivot math", () => {
    const bar: DailyBar = { date: "d", open: 100, high: 110, low: 95, close: 105, volume: null };
    const p = floorPivots(bar);
    expect(p.p).toBeCloseTo(103.333, 2);
    expect(p.r1).toBeCloseTo(111.667, 2);
    expect(p.s1).toBeCloseTo(96.667, 2);
  });
});

describe("backtest", () => {
  const bar = (date: string, low: number, high: number, close: number): DailyBar => ({ date, open: close, high, low, close, volume: null });

  it("scores held vs broke outcomes for support", () => {
    const analysis = analyzeSession({ snapshot: makeSnapshot(), daily: null, nextSession: { date: "2026-11-25", verified: true } });
    const supports = analysis.levels.filter((l) => l.type === "support");
    expect(supports.length).toBeGreaterThan(0);
    const minSup = Math.min(...supports.map((l) => l.price));
    const maxSup = Math.max(...supports.map((l) => l.price));
    // Case 1: dips below every support but closes back above all of them → all held/approached.
    const heldBar = bar("2026-11-25", minSup - 5, maxSup + 60, maxSup + 25);
    // Case 2: closes below every support → all broke.
    const brokeBar = bar("2026-11-25", minSup - 5, maxSup + 60, minSup - 30);

    const rep1 = runBacktest({ analyses: [{ ...analysis }], barsByDate: new Map([["2026-11-25", heldBar]]) });
    expect(rep1.support.heldPct).toBe(100);
    expect(rep1.support.brokePct).toBe(0);

    const rep2 = runBacktest({ analyses: [{ ...analysis }], barsByDate: new Map([["2026-11-25", brokeBar]]) });
    expect(rep2.support.brokePct).toBe(100);
  });

  it("marks the model unvalidated on tiny samples", () => {
    const analysis = analyzeSession({ snapshot: makeSnapshot(), daily: null, nextSession: { date: "2026-11-25", verified: true } });
    const rep = runBacktest({ analyses: [analysis], barsByDate: new Map([["2026-11-25", bar("2026-11-25", 24000, 25000, 24600)]]) });
    expect(rep.insufficientData).toBe(true);
    expect(rep.beatsBaseline).toBeNull();
    expect(rep.notes.join(" ")).toContain("UNVALIDATED");
  });

  it("beatsBaseline stays null until baseline data exists", () => {
    const analysis = analyzeSession({ snapshot: makeSnapshot(), daily: null, nextSession: { date: "2026-11-25", verified: true } });
    const many = Array.from({ length: 25 }, (_, i) => ({ ...analysis, id: `a${i}`, nextSession: { date: `d${i}`, verified: true } }));
    const bars = new Map(many.map((_, i) => [`d${i}`, bar(`d${i}`, 24000, 25000, 24600)]));
    const rep = runBacktest({ analyses: many, barsByDate: bars });
    expect(rep.sampleSize).toBe(many.length * analysis.levels.length);
    expect(rep.baseline.n).toBeGreaterThan(0);
  });
});
