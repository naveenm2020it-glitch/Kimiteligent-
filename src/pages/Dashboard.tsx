import type { CollectResult } from "@/lib/data/orchestrator";
import type { SessionAnalysis, SourceHealth, StoredReport } from "@/lib/types";
import { ConfidenceBar, fmtIN, fmtPct, LevelLadder, OIProfile } from "@/components/charts";
import { LevelCard, SimulatedBanner, SourcePill } from "@/components/bits";
import { availableExpiries, calendarAdapter, collectSession, latestCandidateDate } from "@/lib/data/orchestrator";
import { classifyDate, kindLabel } from "@/lib/calendar/calendarService";
import { expiryRuleLabelFor } from "@/lib/calendar/expiry";
import { api } from "@/lib/data/api";
import { repository, formatBytes } from "@/lib/storage/repository";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Tab = "overview" | "positioning" | "levels" | "sources";

export default function Dashboard() {
  const [date, setDate] = useState(latestCandidateDate());
  const [expiries, setExpiries] = useState<string[]>([]);
  const [expiry, setExpiry] = useState<string>("");
  const [result, setResult] = useState<CollectResult | null>(null);
  const [analysis, setAnalysis] = useState<SessionAnalysis | null>(null);
  const [health, setHealth] = useState<SourceHealth[]>([]);
  const [dayInfo, setDayInfo] = useState<Awaited<ReturnType<typeof classifyDate>>["info"] | null>(null);
  const [storage, setStorage] = useState<{ usage: number; quota: number | null; persistent: boolean } | null>(null);
  const [reports, setReports] = useState<StoredReport[]>([]);
  const [events, setEvents] = useState<{ at: string; level: string; message: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [simulate, setSimulate] = useState(false);
  const [acceptUnverified, setAcceptUnverified] = useState(false);
  const [tab, setTab] = useState<Tab>("overview");

  const loadStatic = useCallback(async () => {
    const [h, stats, reps, evs] = await Promise.all([api.probeSources(), repository.stats(), repository.reports(), repository.events()]);
    setHealth(h);
    setStorage({ usage: stats.usageBytes, quota: stats.quotaBytes, persistent: stats.persistent });
    setReports(reps);
    setEvents(evs);
  }, []);

  // Load the most recent cached analysis on first paint.
  useEffect(() => {
    (async () => {
      await loadStatic();
      const cached = (await repository.analyses())[0];
      if (cached) {
        setDate(cached.tradingDate);
        setExpiry(cached.expiry);
        setAnalysis(cached);
      }
    })();
  }, [loadStatic]);

  useEffect(() => {
    (async () => {
      const { info } = await classifyDate(date, calendarAdapter);
      setDayInfo(info);
      if (info.kind === "trading" || info.kind === "special" || (info.kind === "unverified" && acceptUnverified)) {
        const exps = await availableExpiries(date);
        setExpiries(exps);
        setExpiry((e) => (exps.includes(e) ? e : exps[0] ?? ""));
      } else {
        setExpiries([]);
      }
    })();
  }, [date, acceptUnverified]);

  const run = async () => {
    setBusy(true);
    try {
      const res = await collectSession(date, { expiry: expiry || undefined, simulate, acceptUnverified, force: true });
      setResult(res);
      setAnalysis(res.analysis);
      setBusy(false);
      // refresh storage/log panels without blocking the button
      void loadStatic();
    } finally {
      setBusy(false);
    }
  };

  const selectedExpiryAnalysis = useMemo(
    () => analysis?.expiries.find((e) => e.expiry === analysis.expiry),
    [analysis]
  );
  const selectedChain = useMemo(
    () => (analysis && result?.snapshot?.chains.find((c) => c.expiry === analysis.expiry)) || null,
    [analysis, result]
  );

  const isTradingDay = dayInfo?.kind === "trading" || dayInfo?.kind === "special";
  const showUnverifiedAck = dayInfo?.kind === "unverified";

  return (
    <div className="min-h-dvh bg-background">
      {/* App header */}
      <header className="border-b border-border sticky top-0 z-40 bg-background/95 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center gap-3">
          <Link to="/" className="flex items-center gap-2 mr-2">
            <span className="w-2 h-2 rounded-full bg-primary" />
            <span className="font-display font-semibold tracking-tight">NSE Seller Intelligence</span>
          </Link>
          <nav className="flex items-center gap-1 text-xs font-mono uppercase tracking-wider">
            <span className="px-2 py-1.5 rounded bg-primary/10 text-primary">Dashboard</span>
            <Link to="/app/storage" className="px-2 py-1.5 rounded text-muted-foreground hover:text-foreground transition-colors">Storage</Link>
            <Link to="/app/backtest" className="px-2 py-1.5 rounded text-muted-foreground hover:text-foreground transition-colors">Backtest</Link>
          </nav>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={date}
              min="2019-01-01"
              max={latestCandidateDate()}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              className="bg-secondary border border-border rounded-md px-2 py-1.5 text-sm font-mono min-h-[44px] md:min-h-0"
              aria-label="Analysis date"
            />
            <Select value={expiry} onValueChange={setExpiry} disabled={expiries.length === 0}>
              <SelectTrigger className="w-[150px] font-mono text-xs min-h-[44px] md:min-h-0">
                <SelectValue placeholder="Expiry" />
              </SelectTrigger>
              <SelectContent>
                {expiries.map((e) => (
                  <SelectItem key={e} value={e} className="font-mono text-xs">{e}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button onClick={run} disabled={busy || (!isTradingDay && !showUnverifiedAck)} className="font-mono uppercase tracking-wider text-xs min-h-[44px]">
              {busy ? "Collecting…" : "Collect & analyse"}
            </Button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 space-y-6">
        {/* Session classification line */}
        <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
          <span className="text-muted-foreground uppercase tracking-wider">Session</span>
          {dayInfo && (
            <span className={`px-2 py-1 rounded border ${
              dayInfo.kind === "trading" ? "border-up/40 text-up bg-up/10"
              : dayInfo.kind === "special" ? "border-info/40 text-info bg-info/10"
              : dayInfo.kind === "holiday" ? "border-warn/40 text-warn bg-warn/10"
              : dayInfo.kind === "weekend" ? "border-border text-muted-foreground"
              : "border-down/40 text-down bg-down/10"
            }`}>
              {kindLabel(dayInfo.kind)}{dayInfo.description ? ` — ${dayInfo.description}` : ""}{dayInfo.modifiedHours ? ` (${dayInfo.modifiedHours})` : ""}
            </span>
          )}
          <span className="text-muted-foreground">{expiryRuleLabelFor(date)}</span>
          <div className="flex gap-2 ml-auto flex-wrap">
            {health.map((h) => <SourcePill key={h.id} health={h} />)}
          </div>
        </div>

        {showUnverifiedAck && (
          <div className="rounded-md border border-down/40 bg-down/10 px-4 py-3 text-sm flex flex-wrap items-center gap-3">
            <span className="text-down font-mono text-xs">{dayInfo?.description}</span>
            <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
              <Switch checked={acceptUnverified} onCheckedChange={setAcceptUnverified} />
              I understand the calendar is unverified and accept the risk of analysing this date.
            </label>
          </div>
        )}

        <div className="flex items-center gap-3 text-xs font-mono text-muted-foreground flex-wrap">
          <label className="flex items-center gap-2 cursor-pointer">
            <Switch checked={simulate} onCheckedChange={setSimulate} />
            Simulated mode (watermarked test data)
          </label>
          {storage && (
            <span className="ml-auto">
              Local storage {formatBytes(storage.usage)}{storage.quota ? ` / ${formatBytes(storage.quota)}` : ""}
              {storage.persistent ? " · persistent" : " · not persistent — export backups from Storage page"}
            </span>
          )}
        </div>

        {analysis?.simulated && <SimulatedBanner />}

        {/* Error / empty states */}
        {result?.error && !result.analysis && (
          <div className="rounded-lg border border-down/40 bg-down/[0.06] p-5">
            <h3 className="font-display text-lg text-down mb-2">No prediction generated</h3>
            <p className="text-sm text-muted-foreground leading-relaxed">{result.error}</p>
            {result.warnings.length > 0 && (
              <ul className="mt-3 space-y-1 text-xs font-mono text-muted-foreground">
                {result.warnings.map((w, i) => <li key={i}>· {w}</li>)}
              </ul>
            )}
          </div>
        )}

        {analysis ? (
          <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
            <TabsList className="font-mono text-xs w-full sm:w-fit overflow-x-auto">
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="positioning">Seller positioning</TabsTrigger>
              <TabsTrigger value="levels">Levels &amp; evidence</TabsTrigger>
              <TabsTrigger value="sources">Sources &amp; log</TabsTrigger>
            </TabsList>

            {/* ------------------------------------------------ overview */}
            <TabsContent value="overview" className="mt-6 space-y-6">
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                <StatCard label="Session" value={analysis.tradingDate} sub={result?.fromCache ? "from local cache" : result?.simulated ? "simulated" : "live"} />
                <StatCard label="NIFTY close" value={fmtIN(analysis.spot, 2)} sub={analysis.spotChangePct != null ? fmtPct(analysis.spotChangePct) : "n/a"} tone={analysis.spotChangePct != null && analysis.spotChangePct < 0 ? "down" : "up"} />
                <StatCard label="Expiry analysed" value={analysis.expiry} sub={selectedExpiryAnalysis?.isWeekly ? "weekly" : "monthly"} />
                <StatCard
                  label="Next session"
                  value={analysis.nextSession?.date ?? "—"}
                  sub={analysis.nextSession ? (analysis.nextSession.verified ? "verified calendar" : "unverified") : "not determined"}
                />
                <StatCard label="Levels" value={String(analysis.levels.length)} sub={`${analysis.levels.filter((l) => l.strength === "strong").length} strong / ${analysis.levels.filter((l) => l.strength === "weak").length} weak`} />
                <StatCard label="Reports stored" value={String(reports.length)} sub={storage ? formatBytes(storage.usage) : ""} />
              </div>

              <div className="grid lg:grid-cols-5 gap-6">
                <div className="lg:col-span-3 rounded-lg border border-border bg-card p-5">
                  <h3 className="font-display text-lg mb-1">Predicted levels for {analysis.nextSession?.date ?? "the next session"}</h3>
                  <p className="text-xs text-muted-foreground mb-4 font-mono">Inferred seller positioning — zones, not guarantees. Distinct from observed market data and from whatever happens next.</p>
                  <LevelLadder levels={analysis.levels} spot={analysis.spot} />
                  {analysis.breakZones.length > 0 && (
                    <div className="mt-6 space-y-2">
                      {analysis.breakZones.map((b) => (
                        <div key={b.type} className="flex flex-wrap items-center gap-3 text-xs font-mono border border-border rounded-md px-3 py-2">
                          <span className={b.type === "breakout" ? "text-up" : "text-down"}>{b.type.toUpperCase()}</span>
                          <span className="text-muted-foreground">{b.trigger}</span>
                          <ConfidenceBar value={b.confidence} className="w-40 ml-auto" />
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="lg:col-span-2 rounded-lg border border-border bg-card p-5">
                  <h3 className="font-display text-lg mb-4">Confidence ranking</h3>
                  <div className="space-y-3">
                    {[...analysis.levels].sort((a, b) => b.confidence - a.confidence).map((l) => (
                      <div key={l.price + l.type}>
                        <div className="flex justify-between text-xs font-mono mb-1">
                          <span className={l.type === "support" ? "text-up" : "text-down"}>{l.type === "support" ? "S" : "R"} {fmtIN(l.price)}</span>
                          <span className="text-muted-foreground">{l.strength}</span>
                        </div>
                        <ConfidenceBar value={l.confidence} />
                      </div>
                    ))}
                  </div>
                  {analysis.limitations.length > 0 && (
                    <div className="mt-6">
                      <h4 className="text-[11px] font-mono uppercase tracking-[0.2em] text-warn mb-2">Limitations</h4>
                      <ul className="space-y-1.5 text-xs text-muted-foreground leading-relaxed list-disc pl-4">
                        {analysis.limitations.map((l, i) => <li key={i}>{l}</li>)}
                      </ul>
                    </div>
                  )}
                </div>
              </div>
            </TabsContent>

            {/* ------------------------------------------------ positioning */}
            <TabsContent value="positioning" className="mt-6 space-y-6">
              <div className="grid lg:grid-cols-2 gap-6">
                <div className="rounded-lg border border-border bg-card p-5">
                  <h3 className="font-display text-lg mb-4">Strike-wise open interest — {analysis.expiry}</h3>
                  {selectedChain ? (
                    <OIProfile chain={selectedChain} spot={analysis.spot} levels={analysis.levels} />
                  ) : (
                    <p className="text-sm text-muted-foreground">Chain not available for this expiry.</p>
                  )}
                </div>

                <div className="space-y-6">
                  <div className="rounded-lg border border-border bg-card p-5">
                    <h3 className="font-display text-lg mb-4">Multi-expiry comparison</h3>
                    <table className="w-full text-xs font-mono">
                      <thead>
                        <tr className="text-left text-muted-foreground border-b border-border">
                          <th className="py-2 font-normal">Expiry</th>
                          <th className="py-2 font-normal text-right">CE OI</th>
                          <th className="py-2 font-normal text-right">PE OI</th>
                          <th className="py-2 font-normal text-right">PCR</th>
                          <th className="py-2 font-normal text-right">Conc. (HHI)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {analysis.expiries.map((e) => (
                          <tr key={e.expiry} className={`border-b border-border/50 ${e.expiry === analysis.expiry ? "text-primary" : "text-muted-foreground"}`}>
                            <td className="py-2">{e.expiry}{e.isWeekly ? " W" : " M"}</td>
                            <td className="py-2 text-right tabular">{fmtIN(e.totalCeOI / 1e5, 1)}L</td>
                            <td className="py-2 text-right tabular">{fmtIN(e.totalPeOI / 1e5, 1)}L</td>
                            <td className="py-2 text-right tabular">{e.pcrOi.toFixed(2)}</td>
                            <td className="py-2 text-right tabular">{e.hhiCe.toFixed(2)}/{e.hhiPe.toFixed(2)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <p className="mt-3 text-[11px] text-muted-foreground leading-relaxed">
                      HHI = Herfindahl index of OI concentration (0 = spread thin, 1 = one strike dominates).
                      High concentration at a strike with corroboration across expiries strengthens a level.
                    </p>
                  </div>

                  <div className="rounded-lg border border-border bg-card p-5">
                    <h3 className="font-display text-lg mb-4">Strike activity — {analysis.expiry}</h3>
                    <div className="max-h-72 overflow-y-auto">
                      <table className="w-full text-xs font-mono">
                        <thead className="sticky top-0 bg-card">
                          <tr className="text-left text-muted-foreground border-b border-border">
                            <th className="py-2 font-normal">Strike</th>
                            <th className="py-2 font-normal">Side</th>
                            <th className="py-2 font-normal text-right">OI</th>
                            <th className="py-2 font-normal text-right">Share</th>
                            <th className="py-2 font-normal text-right">ΔOI</th>
                            <th className="py-2 font-normal">Activity</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selectedExpiryAnalysis?.strikes
                            .slice()
                            .sort((a, b) => b.oi - a.oi)
                            .slice(0, 15)
                            .map((s) => (
                              <tr key={s.strike} className="border-b border-border/40 text-muted-foreground">
                                <td className="py-1.5 tabular text-foreground">{fmtIN(s.strike)}</td>
                                <td className={`py-1.5 ${s.side === "PE" ? "text-up" : "text-down"}`}>{s.side}</td>
                                <td className="py-1.5 text-right tabular">{fmtIN(s.oi / 1e5, 1)}L</td>
                                <td className="py-1.5 text-right tabular">{s.oiSharePct.toFixed(1)}%</td>
                                <td className={`py-1.5 text-right tabular ${s.changeInOi > 0 ? "text-up" : s.changeInOi < 0 ? "text-down" : ""}`}>
                                  {s.changeInOi > 0 ? "+" : ""}{fmtIN(s.changeInOi / 1e5, 1)}L
                                </td>
                                <td className="py-1.5">{s.activity}</td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                    <p className="mt-3 text-[11px] text-muted-foreground leading-relaxed">
                      Activity is inferred from ΔOI × price direction: “writing” = new positions opened against the
                      day's move (inferred sellers); “covering/unwinding” = positions closed. It is an inference from
                      market data, never a direct observation of who holds what.
                    </p>
                  </div>
                </div>
              </div>
            </TabsContent>

            {/* ------------------------------------------------ levels */}
            <TabsContent value="levels" className="mt-6 space-y-4">
              <div className="grid md:grid-cols-2 gap-4">
                {analysis.levels.map((l) => <LevelCard key={l.price + l.type} level={l} />)}
              </div>
              {analysis.levels.length === 0 && (
                <div className="rounded-lg border border-warn/40 bg-warn/[0.06] p-5 text-sm text-muted-foreground">
                  The engine found no defensible levels for this session. Producing no levels is a valid, honest outcome —
                  it means the evidence was insufficient.
                </div>
              )}
              <div className="rounded-lg border border-border bg-card p-5">
                <h3 className="font-display text-lg mb-2">Methodology &amp; caveats</h3>
                <ul className="text-xs text-muted-foreground space-y-1.5 leading-relaxed list-disc pl-4">
                  <li>Levels are <em>inferred</em> from open interest, ΔOI, volume and price — not observable seller identities.</li>
                  <li>Confidence scores are weighted sums of independent signals, capped at 95 and reduced on data-quality issues.</li>
                  <li>No level is guaranteed to hold or break. These are zones where seller positioning suggests a reaction is more likely.</li>
                  <li>Only information up to {analysis.tradingDate} close was used — no look-ahead bias.</li>
                  {analysis.limitations.map((l, i) => <li key={i} className="text-warn">{l}</li>)}
                </ul>
              </div>
            </TabsContent>

            {/* ------------------------------------------------ sources */}
            <TabsContent value="sources" className="mt-6 space-y-6">
              <div className="grid md:grid-cols-3 gap-4">
                {health.map((h) => (
                  <div key={h.id} className="rounded-lg border border-border bg-card p-4">
                    <div className="flex items-center justify-between mb-2">
                      <span className="font-mono text-xs uppercase tracking-wider">{h.label}</span>
                      <SourcePill health={h} />
                    </div>
                    <p className="text-xs text-muted-foreground">{h.detail}</p>
                    <p className="text-[11px] font-mono text-muted-foreground mt-2">
                      {h.lastCheckedAt ? new Date(h.lastCheckedAt).toLocaleString() : "never"} · {h.latencyMs != null ? `${h.latencyMs}ms` : "—"}
                    </p>
                  </div>
                ))}
              </div>
              <div className="rounded-lg border border-border bg-card p-5">
                <h3 className="font-display text-lg mb-4">Collection &amp; processing log</h3>
                {events.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No events yet. Run a collection to populate the log.</p>
                ) : (
                  <div className="max-h-80 overflow-y-auto font-mono text-xs space-y-1">
                    {events.map((e, i) => (
                      <div key={i} className="flex gap-3 py-1 border-b border-border/40">
                        <span className="text-muted-foreground shrink-0">{new Date(e.at).toLocaleString()}</span>
                        <span className={e.level === "error" ? "text-down" : e.level === "warn" ? "text-warn" : "text-up"}>{e.level}</span>
                        <span className="text-muted-foreground">{e.message}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </TabsContent>
          </Tabs>
        ) : (
          !result?.error && (
            <div className="rounded-lg border border-border bg-card p-10 text-center">
              <h3 className="font-display text-xl mb-2">No analysis loaded</h3>
              <p className="text-sm text-muted-foreground max-w-md mx-auto">
                Pick a trading date and press <span className="font-mono text-primary">Collect &amp; analyse</span>.
                The app downloads the relevant reports, stores them locally, and builds the seller-position picture.
                Historical sessions use only information available up to that date's close.
              </p>
            </div>
          )
        )}
      </main>
    </div>
  );
}

function StatCard({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "up" | "down" }) {
  return (
    <div className="rounded-lg border border-border bg-card p-3.5">
      <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-muted-foreground mb-1.5">{label}</p>
      <p className={`font-display text-lg tabular truncate ${tone === "up" ? "text-up" : tone === "down" ? "text-down" : ""}`}>{value}</p>
      {sub && <p className="text-[11px] font-mono text-muted-foreground mt-1 truncate">{sub}</p>}
    </div>
  );
}
