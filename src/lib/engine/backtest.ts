import type { BacktestReport, DailyBar, LevelResult, SessionAnalysis } from "@/lib/types";

/**
 * Point-in-time backtesting.
 *
 * Every evaluated analysis was generated strictly from data available at that
 * session's close (the orchestrator enforces this by only storing analyses
 * built from dated snapshots). The next session's actual OHLC is used ONLY to
 * score the previously stored prediction — never to regenerate it.
 */

const MIN_SAMPLE_FOR_VALIDATION = 20;

function bucketOf(confidence: number): string {
  if (confidence < 55) return "<55";
  if (confidence < 70) return "55–69";
  return "≥70";
}

export interface BacktestInput {
  analyses: SessionAnalysis[];
  /** next-session actual OHLC keyed by the NEXT session date. */
  barsByDate: Map<string, DailyBar>;
}

export function runBacktest({ analyses, barsByDate }: BacktestInput): BacktestReport {
  const results: LevelResult[] = [];
  const baselineResults: { type: "support" | "resistance"; held: boolean; touched: boolean }[] = [];

  for (const a of analyses) {
    if (!a.nextSession) continue;
    const bar = barsByDate.get(a.nextSession.date);
    if (!bar) continue;

    for (const level of a.levels) {
      const isSupport = level.type === "support";
      const extreme = isSupport ? bar.low : bar.high; // closest approach uses the adverse extreme
      const closestDistance = Math.abs(extreme - level.price);

      let outcome: LevelResult["outcome"];
      if (isSupport) {
        if (bar.low > level.zoneHigh) outcome = "no-touch";
        else if (bar.close < level.price) outcome = "broke";
        else if (bar.low < level.price) outcome = "approached";
        else outcome = "held";
      } else {
        if (bar.high < level.zoneLow) outcome = "no-touch";
        else if (bar.close > level.price) outcome = "broke";
        else if (bar.high > level.price) outcome = "approached";
        else outcome = "held";
      }

      results.push({
        analysisId: a.id,
        tradingDate: a.tradingDate,
        type: level.type,
        price: level.price,
        confidence: level.confidence,
        outcome,
        closestDistance,
        nextSessionDate: a.nextSession.date,
      });
    }

    // Baseline: naive highest-OI strike strategy on the same session.
    const sel = a.expiries.find((e) => e.expiry === a.expiry);
    if (sel) {
      const peStrikes = sel.strikes.filter((s) => s.side === "PE" && s.strike <= a.spot);
      const ceStrikes = sel.strikes.filter((s) => s.side === "CE" && s.strike >= a.spot);
      const peMax = peStrikes.sort((x, y) => y.oi - x.oi)[0];
      const ceMax = ceStrikes.sort((x, y) => y.oi - x.oi)[0];
      if (peMax) {
        baselineResults.push({
          type: "support",
          touched: bar.low <= peMax.strike,
          held: bar.low <= peMax.strike ? bar.close >= peMax.strike : true,
        });
      }
      if (ceMax) {
        baselineResults.push({
          type: "resistance",
          touched: bar.high >= ceMax.strike,
          held: bar.high >= ceMax.strike ? bar.close <= ceMax.strike : true,
        });
      }
    }
  }

  const summarize = (rs: LevelResult[]) => {
    const n = rs.length;
    if (n === 0) return { n: 0, heldPct: 0, brokePct: 0, noTouchPct: 0, meanClosestDistance: null };
    const pct = (f: (r: LevelResult) => boolean) => (rs.filter(f).length / n) * 100;
    return {
      n,
      heldPct: pct((r) => r.outcome === "held" || r.outcome === "approached"),
      brokePct: pct((r) => r.outcome === "broke"),
      noTouchPct: pct((r) => r.outcome === "no-touch"),
      meanClosestDistance: rs.reduce((a, r) => a + (r.closestDistance ?? 0), 0) / n,
    };
  };

  const support = summarize(results.filter((r) => r.type === "support"));
  const resistance = summarize(results.filter((r) => r.type === "resistance"));

  const byConfidence = ["<55", "55–69", "≥70"].map((bucket) => {
    const rs = results.filter((r) => bucketOf(r.confidence) === bucket);
    return {
      bucket,
      n: rs.length,
      heldPct: rs.length ? (rs.filter((r) => r.outcome === "held" || r.outcome === "approached").length / rs.length) * 100 : 0,
    };
  });

  const baseSupport = baselineResults.filter((b) => b.type === "support");
  const baseResistance = baselineResults.filter((b) => b.type === "resistance");
  const baseline = {
    supportHeldPct: baseSupport.length ? (baseSupport.filter((b) => b.held).length / baseSupport.length) * 100 : null,
    resistanceHeldPct: baseResistance.length ? (baseResistance.filter((b) => b.held).length / baseResistance.length) * 100 : null,
    n: baselineResults.length,
  };

  const n = results.length;
  const insufficientData = n < MIN_SAMPLE_FOR_VALIDATION;
  let beatsBaseline: boolean | null = null;
  if (!insufficientData && baseline.supportHeldPct != null && baseline.resistanceHeldPct != null) {
    beatsBaseline = support.heldPct > baseline.supportHeldPct && resistance.heldPct > baseline.resistanceHeldPct;
  }

  const notes: string[] = [];
  if (insufficientData) {
    notes.push(
      `Sample of ${n} scored levels is below the ${MIN_SAMPLE_FOR_VALIDATION}-level threshold — ` +
        "the engine is UNVALIDATED, not accurate. Collect more sessions (run daily, or backfill historical dates) before trusting the numbers."
    );
  } else if (beatsBaseline === false) {
    notes.push("The engine did NOT beat the naive highest-OI baseline on this sample. Results are reported honestly; do not trade on these levels.");
  } else if (beatsBaseline === true) {
    notes.push("The engine beat the naive baseline on this sample — a necessary but not sufficient condition. Continue monitoring out-of-sample.");
  }
  const simulatedCount = analyses.filter((a) => a.simulated).length;
  if (simulatedCount > 0) {
    notes.push(`${simulatedCount} of ${analyses.length} sessions used clearly-marked simulated data and are excluded from validation claims.`);
  }

  return {
    id: `backtest-${Date.now()}`,
    generatedAt: new Date().toISOString(),
    sampleSize: n,
    support,
    resistance,
    byConfidence,
    baseline,
    beatsBaseline,
    insufficientData,
    notes,
  };
}
