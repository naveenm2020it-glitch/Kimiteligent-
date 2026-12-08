import type { BacktestReport, DailyBar, LevelResult } from "@/lib/types";
import { runBacktest } from "@/lib/engine/backtest";
import { repository } from "@/lib/storage/repository";
import { ConfidenceBar, fmtIN } from "@/components/charts";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";

/**
 * Backtesting & model validation — genuine numbers only.
 * Every scored level was predicted strictly from data available at that
 * session's close. If the sample is too small, the page says UNVALIDATED
 * instead of dressing up noise as accuracy.
 */
export default function BacktestPage() {
  const [report, setReport] = useState<BacktestReport | null>(null);
  const [results, setResults] = useState<LevelResult[]>([]);
  const [running, setRunning] = useState(false);
  const [counts, setCounts] = useState<{ analyses: number; real: number; simulated: number; priceBars: number } | null>(null);

  const loadCounts = useCallback(async () => {
    const [analyses, bars] = await Promise.all([repository.analyses(), repository.bars()]);
    setCounts({
      analyses: analyses.length,
      real: analyses.filter((a) => !a.simulated).length,
      simulated: analyses.filter((a) => a.simulated).length,
      priceBars: bars.length,
    });
  }, []);

  useEffect(() => {
    loadCounts();
  }, [loadCounts]);

  const run = async () => {
    setRunning(true);
    try {
      const [analyses, bars] = await Promise.all([repository.analyses(), repository.bars()]);
      const realAnalyses = analyses.filter((a) => !a.simulated);
      // Evaluate ONLY on real sessions for validation; simulated sessions can
      // be inspected separately but never count toward claims.
      const rep = runBacktest({ analyses: realAnalyses, barsByDate: new Map(bars.map((b: DailyBar) => [b.date, b])) });
      setReport(rep);

      // Rebuild per-level results for the table.
      const rs: LevelResult[] = [];
      for (const a of realAnalyses) {
        if (!a.nextSession) continue;
        const bar = bars.find((b) => b.date === a.nextSession!.date);
        if (!bar) continue;
        for (const level of a.levels) {
          const isS = level.type === "support";
          const extreme = isS ? bar.low : bar.high;
          const closestDistance = Math.abs(extreme - level.price);
          let outcome: LevelResult["outcome"];
          if (isS) {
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
          rs.push({ analysisId: a.id, tradingDate: a.tradingDate, type: level.type, price: level.price, confidence: level.confidence, outcome, closestDistance, nextSessionDate: a.nextSession.date });
        }
      }
      setResults(rs.sort((x, y) => y.tradingDate.localeCompare(x.tradingDate)));
      await repository.logEvent("info", `Backtest run: ${rep.sampleSize} levels scored, ${rep.insufficientData ? "insufficient data for validation" : rep.beatsBaseline ? "beat baseline" : "did not beat baseline"}.`);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="min-h-dvh bg-background">
      <header className="border-b border-border sticky top-0 z-40 bg-background/95 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center gap-3">
          <Link to="/" className="flex items-center gap-2 mr-2">
            <span className="w-2 h-2 rounded-full bg-primary" />
            <span className="font-display font-semibold tracking-tight">NSE Seller Intelligence</span>
          </Link>
          <nav className="flex items-center gap-1 text-xs font-mono uppercase tracking-wider">
            <Link to="/app" className="px-2 py-1.5 rounded text-muted-foreground hover:text-foreground transition-colors">Dashboard</Link>
            <Link to="/app/storage" className="px-2 py-1.5 rounded text-muted-foreground hover:text-foreground transition-colors">Storage</Link>
            <span className="px-2 py-1.5 rounded bg-primary/10 text-primary">Backtest</span>
          </nav>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 space-y-6">
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <h1 className="font-display text-2xl md:text-3xl tracking-tight">Backtesting &amp; validation</h1>
            <p className="text-sm text-muted-foreground mt-1 max-w-3xl leading-relaxed">
              Each stored session is replayed exactly as it was predicted — point-in-time data only, no look-ahead —
              and scored against the next session's actual OHLC. Simulated sessions are excluded from every claim.
            </p>
          </div>
          <Button onClick={run} disabled={running} className="ml-auto font-mono uppercase tracking-wider text-xs min-h-[44px]">
            {running ? "Scoring…" : "Run backtest"}
          </Button>
        </div>

        {counts && (
          <p className="text-xs font-mono text-muted-foreground">
            Stored: {counts.analyses} session(s) — {counts.real} real, {counts.simulated} simulated · {counts.priceBars} daily price bar(s).
            {counts.real === 0 && " Collect real sessions from the Dashboard to build a validation sample."}
          </p>
        )}

        {report && (
          <>
            {/* Validation verdict */}
            <div className={`rounded-lg border p-5 ${report.insufficientData ? "border-warn/50 bg-warn/[0.06]" : report.beatsBaseline ? "border-up/50 bg-up/[0.06]" : "border-down/50 bg-down/[0.06]"}`}>
              <div className="flex flex-wrap items-center gap-3">
                <span className={`font-display text-xl ${report.insufficientData ? "text-warn" : report.beatsBaseline ? "text-up" : "text-down"}`}>
                  {report.insufficientData ? "UNVALIDATED — insufficient sample" : report.beatsBaseline ? "Passed baseline comparison" : "Did not beat baseline"}
                </span>
                <span className="text-xs font-mono text-muted-foreground ml-auto">{report.sampleSize} levels scored · generated {new Date(report.generatedAt).toLocaleString()}</span>
              </div>
              <ul className="mt-3 space-y-1 text-xs text-muted-foreground leading-relaxed list-disc pl-4">
                {report.notes.map((n, i) => <li key={i}>{n}</li>)}
              </ul>
            </div>

            <div className="grid md:grid-cols-2 gap-4">
              <SideCard title="Support levels" data={report.support} type="support" />
              <SideCard title="Resistance levels" data={report.resistance} type="resistance" />
            </div>

            <div className="grid md:grid-cols-2 gap-4">
              <div className="rounded-lg border border-border bg-card p-5">
                <h3 className="font-display text-lg mb-4">Hold rate by confidence bucket</h3>
                <div className="space-y-3">
                  {report.byConfidence.map((b) => (
                    <div key={b.bucket}>
                      <div className="flex justify-between text-xs font-mono mb-1">
                        <span className="text-muted-foreground">Confidence {b.bucket}</span>
                        <span className="text-muted-foreground">{b.n} level(s)</span>
                      </div>
                      <ConfidenceBar value={Math.round(b.heldPct)} />
                    </div>
                  ))}
                </div>
                <p className="mt-3 text-[11px] text-muted-foreground">If the model is sound, higher-confidence buckets should hold more often. Small samples make buckets noisy.</p>
              </div>

              <div className="rounded-lg border border-border bg-card p-5">
                <h3 className="font-display text-lg mb-4">Engine vs naive baseline</h3>
                <table className="w-full text-xs font-mono">
                  <thead>
                    <tr className="text-left text-muted-foreground border-b border-border">
                      <th className="py-2 font-normal">Strategy</th>
                      <th className="py-2 font-normal text-right">Support held</th>
                      <th className="py-2 font-normal text-right">Resistance held</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-b border-border/50">
                      <td className="py-2 text-foreground">This engine</td>
                      <td className="py-2 text-right tabular text-up">{report.support.n ? `${report.support.heldPct.toFixed(1)}%` : "—"}</td>
                      <td className="py-2 text-right tabular text-up">{report.resistance.n ? `${report.resistance.heldPct.toFixed(1)}%` : "—"}</td>
                    </tr>
                    <tr>
                      <td className="py-2 text-muted-foreground">Naive: highest-OI strike</td>
                      <td className="py-2 text-right tabular text-muted-foreground">{report.baseline.supportHeldPct != null ? `${report.baseline.supportHeldPct.toFixed(1)}%` : "—"}</td>
                      <td className="py-2 text-right tabular text-muted-foreground">{report.baseline.resistanceHeldPct != null ? `${report.baseline.resistanceHeldPct.toFixed(1)}%` : "—"}</td>
                    </tr>
                  </tbody>
                </table>
                <p className="mt-3 text-[11px] text-muted-foreground leading-relaxed">
                  The naive baseline labels the single highest-OI PE strike “support” and highest-OI CE strike
                  “resistance” — exactly the shortcut this product refuses to take. Beating it is the minimum bar.
                </p>
              </div>
            </div>

            {results.length > 0 && (
              <div className="rounded-lg border border-border bg-card p-5">
                <h3 className="font-display text-lg mb-4">Level-by-level results</h3>
                <div className="max-h-96 overflow-y-auto">
                  <table className="w-full text-xs font-mono">
                    <thead className="sticky top-0 bg-card">
                      <tr className="text-left text-muted-foreground border-b border-border">
                        <th className="py-2 font-normal">Predicted for</th>
                        <th className="py-2 font-normal">Type</th>
                        <th className="py-2 font-normal text-right">Level</th>
                        <th className="py-2 font-normal text-right">Conf.</th>
                        <th className="py-2 font-normal text-right">Next session</th>
                        <th className="py-2 font-normal">Outcome</th>
                        <th className="py-2 font-normal text-right">Closest approach</th>
                      </tr>
                    </thead>
                    <tbody>
                      {results.map((r, i) => (
                        <tr key={i} className="border-b border-border/40 text-muted-foreground">
                          <td className="py-1.5 tabular">{r.tradingDate}</td>
                          <td className={`py-1.5 ${r.type === "support" ? "text-up" : "text-down"}`}>{r.type}</td>
                          <td className="py-1.5 text-right tabular text-foreground">{fmtIN(r.price)}</td>
                          <td className="py-1.5 text-right tabular">{r.confidence}</td>
                          <td className="py-1.5 text-right tabular">{r.nextSessionDate}</td>
                          <td className={`py-1.5 ${r.outcome === "broke" ? "text-down" : r.outcome === "held" || r.outcome === "approached" ? "text-up" : ""}`}>{r.outcome}</td>
                          <td className="py-1.5 text-right tabular">{r.closestDistance != null ? `${r.closestDistance.toFixed(1)} pts` : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}

        {!report && (
          <div className="rounded-lg border border-border bg-card p-10 text-center">
            <h3 className="font-display text-xl mb-2">No backtest run yet</h3>
            <p className="text-sm text-muted-foreground max-w-md mx-auto">
              Collect real sessions over multiple days, then run the backtest. The engine's honest verdict — including
              “insufficient data” — appears here.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}

function SideCard({ title, data, type }: { title: string; data: BacktestReport["support"]; type: "support" | "resistance" }) {
  return (
    <div className="rounded-lg border border-border bg-card p-5">
      <h3 className={`font-display text-lg mb-4 ${type === "support" ? "text-up" : "text-down"}`}>{title}</h3>
      {data.n === 0 ? (
        <p className="text-sm text-muted-foreground">No scored levels of this type yet.</p>
      ) : (
        <div className="grid grid-cols-2 gap-3 text-xs font-mono">
          <Metric label="Levels scored" value={String(data.n)} />
          <Metric label="Held / approached" value={`${data.heldPct.toFixed(1)}%`} tone="up" />
          <Metric label="Broke" value={`${data.brokePct.toFixed(1)}%`} tone="down" />
          <Metric label="No touch" value={`${data.noTouchPct.toFixed(1)}%`} />
          <Metric label="Mean closest approach" value={data.meanClosestDistance != null ? `${data.meanClosestDistance.toFixed(1)} pts` : "—"} wide />
        </div>
      )}
    </div>
  );
}

function Metric({ label, value, tone, wide }: { label: string; value: string; tone?: "up" | "down"; wide?: boolean }) {
  return (
    <div className={`rounded-md bg-secondary/50 px-3 py-2 ${wide ? "col-span-2" : ""}`}>
      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className={`text-base tabular ${tone === "up" ? "text-up" : tone === "down" ? "text-down" : "text-foreground"}`}>{value}</p>
    </div>
  );
}
