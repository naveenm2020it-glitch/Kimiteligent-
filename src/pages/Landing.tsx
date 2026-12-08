import type { SessionAnalysis } from "@/lib/types";
import { ConfidenceBar, fmtIN, fmtPct, LevelLadder } from "@/components/charts";
import { SectionHeading, SourcePill, Ticker } from "@/components/bits";
import { Reveal } from "@/components/Reveal";
import { analyzeSession } from "@/lib/engine/analyze";
import { bundledOnlyAdapter } from "@/lib/data/orchestrator";
import { simulateSession } from "@/lib/data/simulate";
import { nextTradingSession } from "@/lib/calendar/calendarService";
import { api } from "@/lib/data/api";
import type { SourceHealth } from "@/lib/types";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";

/**
 * Landing page — a single conversion narrative:
 * hero (with the real product UI embedded) → value proposition → how it works
 * → honest validation → offer → CTA → footer.
 */

// A fixed recent date keeps the embedded preview deterministic across loads.
const PREVIEW_DATE = "2026-11-24";

export default function Landing() {
  const [health, setHealth] = useState<SourceHealth[]>([]);
  const [preview, setPreview] = useState<SessionAnalysis | null>(null);

  useEffect(() => {
    api.probeSources().then(setHealth).catch(() => {});
    (async () => {
      const sim = await simulateSession(PREVIEW_DATE, bundledOnlyAdapter);
      setPreview(
        analyzeSession({
          snapshot: sim.snapshot,
          daily: sim.daily,
          nextSession: await nextTradingSession(PREVIEW_DATE, bundledOnlyAdapter),
        })
      );
    })();
  }, []);

  const tickerItems = useMemo(() => {
    const items: { label: string; value: string; tone?: "up" | "down" | "warn" | "neutral" }[] = [
      { label: "Product", value: "NSE Seller Intelligence", tone: "neutral" },
      { label: "Method", value: "Seller positioning → S/R zones", tone: "neutral" },
      { label: "Calendar", value: "Dynamic · any verified year", tone: "neutral" },
      { label: "Storage", value: "Local-first · IndexedDB", tone: "neutral" },
      { label: "Cost", value: "Free · self-hosted", tone: "up" },
    ];
    for (const h of health) {
      items.push({ label: h.id.toUpperCase(), value: h.status, tone: h.status === "ok" ? "up" : h.status === "untested" ? "neutral" : "warn" });
    }
    return items;
  }, [health]);

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <Ticker items={tickerItems} />

      {/* Nav */}
      <header className="sticky top-0 z-40 bg-background/90 backdrop-blur border-b border-border">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center gap-6">
          <Link to="/" className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-sm bg-primary" />
            <span className="font-display font-semibold tracking-tight">NSE Seller Intelligence</span>
          </Link>
          <nav className="hidden md:flex items-center gap-5 text-xs font-mono uppercase tracking-wider text-muted-foreground ml-4">
            <a href="#product" className="hover:text-foreground transition-colors">Product</a>
            <a href="#method" className="hover:text-foreground transition-colors">Method</a>
            <a href="#validation" className="hover:text-foreground transition-colors">Validation</a>
            <a href="#offer" className="hover:text-foreground transition-colors">Self-hosting</a>
          </nav>
          <Link to="/app" className="ml-auto">
            <Button className="font-mono uppercase tracking-wider text-xs min-h-[44px]">Launch app</Button>
          </Link>
        </div>
      </header>

      {/* ------------------------------------------------------------- hero */}
      <section className="max-w-7xl mx-auto px-4 pt-14 pb-10">
        <div className="grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-10 items-start">
          <div className="pt-4 min-w-0">
            <Reveal>
              <p className="text-[11px] font-mono uppercase tracking-[0.3em] text-primary mb-4">For NIFTY option buyers</p>
              <h1 className="font-display text-4xl md:text-5xl lg:text-[3.4rem] leading-[1.05] tracking-tight">
                See where the sellers are sitting{" "}
                <span className="text-primary">before</span> you take the trade.
              </h1>
            </Reveal>
            <Reveal delay={120}>
              <p className="mt-6 text-muted-foreground leading-relaxed max-w-xl">
                Option sellers leave footprints in open interest, ΔOI and volume. NSE Seller Intelligence reads those
                footprints across multiple expiries, weighs the evidence, and shows you evidence-based support and
                resistance zones for the next session — with the reasoning behind every level, never just unexplained numbers.
              </p>
            </Reveal>
            <Reveal delay={220}>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link to="/app"><Button size="lg" className="font-mono uppercase tracking-wider text-xs min-h-[44px]">Run your first session</Button></Link>
                <a href="#method"><Button size="lg" variant="outline" className="font-mono uppercase tracking-wider text-xs min-h-[44px]">How it decides</Button></a>
              </div>
              <p className="mt-4 text-[11px] font-mono text-muted-foreground">
                Free forever · your data never leaves your browser · no prediction when evidence is insufficient
              </p>
            </Reveal>
            <Reveal delay={300}>
              <div className="mt-8 flex flex-wrap gap-2">
                {health.map((h) => <SourcePill key={h.id} health={h} />)}
              </div>
            </Reveal>
          </div>

          {/* Embedded product dashboard — the interface IS the hero */}
          <Reveal delay={180} className="min-w-0">
            <div className="rounded-xl border border-border bg-card overflow-hidden glow-mint">
              <div className="flex items-center gap-2 px-4 py-2.5 border-b border-border bg-secondary/50">
                <span className="w-2 h-2 rounded-full bg-up" />
                <span className="w-2 h-2 rounded-full bg-warn" />
                <span className="w-2 h-2 rounded-full bg-down" />
                <span className="ml-2 text-[11px] font-mono uppercase tracking-wider text-muted-foreground">Live product preview — {PREVIEW_DATE}</span>
                <span className="ml-auto text-[10px] font-mono text-warn border border-warn/40 rounded px-1.5 py-0.5">SIMULATED ILLUSTRATION</span>
              </div>
              {preview ? (
                <div className="p-4 md:p-5 grid md:grid-cols-2 gap-4">
                  <div>
                    <div className="flex gap-2 mb-4">
                      <Stat label="NIFTY" value={fmtIN(preview.spot, 2)} tone={preview.spotChangePct != null && preview.spotChangePct < 0 ? "down" : "up"} sub={preview.spotChangePct != null ? fmtPct(preview.spotChangePct) : ""} />
                      <Stat label="Expiry" value={preview.expiry} sub={preview.expiries.find((e) => e.expiry === preview.expiry)?.isWeekly ? "weekly" : "monthly"} />
                      <Stat label="Next session" value={preview.nextSession?.date ?? "—"} sub="verified calendar" />
                    </div>
                    <LevelLadder levels={preview.levels} spot={preview.spot} />
                  </div>
                  <div className="space-y-3">
                    {[...preview.levels].sort((a, b) => b.confidence - a.confidence).slice(0, 4).map((l) => (
                      <div key={l.price + l.type} className={`rounded-md border px-3 py-2.5 ${l.type === "support" ? "border-up/30" : "border-down/30"}`}>
                        <div className="flex justify-between text-xs font-mono">
                          <span className={l.type === "support" ? "text-up" : "text-down"}>{l.type.toUpperCase()} · {l.strength}</span>
                          <span className="text-foreground tabular">{fmtIN(l.price)}</span>
                        </div>
                        <ConfidenceBar value={l.confidence} className="mt-2" />
                        <p className="mt-2 text-[10px] font-mono text-muted-foreground truncate">{l.evidence[0]?.detail}</p>
                      </div>
                    ))}
                    <div className="rounded-md border border-border px-3 py-2.5">
                      <p className="text-[10px] font-mono text-muted-foreground leading-relaxed">
                        Every level carries its evidence — OI walls, fresh writing, multi-expiry corroboration, pivot
                        agreement — and its limitations. No black box.
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-10 text-center text-sm text-muted-foreground font-mono">Loading preview…</div>
              )}
            </div>
          </Reveal>
        </div>
      </section>

      {/* ------------------------------------------------------ value prop */}
      <section id="product" className="max-w-7xl mx-auto px-4 py-16">
        <Reveal>
          <SectionHeading
            kicker="Why it's different"
            title="Not the highest-OI strike, dressed up as analysis."
            sub="Most free tools pick the biggest open-interest number and call it support. Seller Intelligence combines independent signals, checks them against multiple expiries, and says no when the evidence is thin."
          />
        </Reveal>
        <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-px bg-border rounded-xl overflow-hidden border border-border">
          {[
            {
              t: "Multi-signal evidence",
              d: "OI concentration, ΔOI × price behaviour, volume, multi-expiry corroboration and classic pivot cross-checks — each level's confidence is the weighted sum of what actually supports it.",
            },
            {
              t: "Dynamic calendar, any year",
              d: "Trading days, holidays, Muhurat and special sessions come from a versioned calendar service refreshed from NSE publications. Years without a verified calendar are reported unverified — never guessed.",
            },
            {
              t: "Local-first storage",
              d: "Reports download to your browser's IndexedDB, are hashed for integrity, and can be exported, re-imported and deleted by category. The server is a dumb pipe and retains nothing.",
            },
            {
              t: "Honest validation",
              d: "A built-in backtest scores predictions against the next session's actual move, compares against the naive baseline, and will tell you UNVALIDATED when the sample is too small.",
            },
          ].map((f, i) => (
            <Reveal key={f.t} delay={i * 90}>
              <div className="bg-card p-6 h-full">
                <p className="font-display text-lg mb-2">{f.t}</p>
                <p className="text-sm text-muted-foreground leading-relaxed">{f.d}</p>
              </div>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ------------------------------------------------------ how it works */}
      <section id="method" className="border-y border-border bg-secondary/20">
        <div className="max-w-7xl mx-auto px-4 py-16">
          <Reveal>
            <SectionHeading
              kicker="Method"
              title="Collect → Infer → Decide."
              sub="Three stages, each inspectable. Nothing is fabricated: if a source is down, you see it; if evidence is insufficient, no level is produced."
            />
          </Reveal>
          <div className="grid md:grid-cols-3 gap-6">
            {[
              {
                n: "01",
                t: "Collect",
                d: "Pick any trading date — today or years back. The app resolves the verified calendar, downloads the option chain and index data through free public sources, validates every payload, and stores the originals locally with SHA-256 integrity hashes.",
                mono: "nse → yahoo → stooq\nhash → validate → store",
              },
              {
                n: "02",
                t: "Infer",
                d: "The engine separates CE and PE positioning, classifies writing vs unwinding from ΔOI and price behaviour, finds strikes corroborated across expiries, clusters them into zones and scores confidence from the evidence — with an explicit penalty when data quality is poor.",
                mono: "OI wall + fresh writing\n+ multi-expiry + pivot agree",
              },
              {
                n: "03",
                t: "Decide",
                d: "You get strong/weak support and resistance zones, breakout and breakdown triggers, and the reasoning behind each level. Then the next session is scored honestly in the backtest — held, broke, or never touched.",
                mono: "S 24,300 · 78 · strong\nR 24,650 · 71 · strong",
              },
            ].map((s, i) => (
              <Reveal key={s.n} delay={i * 110}>
                <div className="rounded-xl border border-border bg-card p-6 h-full">
                  <p className="font-mono text-primary text-sm mb-3">{s.n}</p>
                  <p className="font-display text-2xl mb-3">{s.t}</p>
                  <p className="text-sm text-muted-foreground leading-relaxed mb-4">{s.d}</p>
                  <pre className="text-[11px] font-mono text-muted-foreground bg-secondary/60 rounded-md p-3 whitespace-pre-wrap">{s.mono}</pre>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------ validation */}
      <section id="validation" className="max-w-7xl mx-auto px-4 py-16">
        <Reveal>
          <SectionHeading
            kicker="Validation"
            title="It reports its own score. Honesty is a feature."
            sub="Every prediction is stored with its evidence. The backtest replays them against what the market actually did — and reports failure as plainly as success. No cherry-picked win rate, no curve-fitted backtest."
          />
        </Reveal>
        <div className="grid md:grid-cols-3 gap-6">
          {[
            { t: "Point-in-time only", d: "Historical analyses use strictly the data available at that session's close. No look-ahead bias, no data leakage." },
            { t: "Baseline comparison", d: "Results are judged against the naive highest-OI-strike strategy — the shortcut this product refuses to take. Beating it is the minimum bar, not the finish line." },
            { t: "Out-of-sample culture", d: "Holdout discipline is designed in: simulated sessions are watermarked and excluded from every validation claim, and small samples render an explicit UNVALIDATED verdict." },
          ].map((v, i) => (
            <Reveal key={v.t} delay={i * 100}>
              <div className="border-l-2 border-primary/60 pl-5 py-1">
                <p className="font-display text-xl mb-2">{v.t}</p>
                <p className="text-sm text-muted-foreground leading-relaxed">{v.d}</p>
              </div>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ------------------------------------------------------ offer */}
      <section id="offer" className="border-y border-border bg-secondary/20">
        <div className="max-w-7xl mx-auto px-4 py-16 grid lg:grid-cols-2 gap-10 items-center">
          <Reveal className="min-w-0">
            <SectionHeading
              kicker="The offer"
              title="Free. Self-hosted. Yours."
              sub="No subscriptions, no paid APIs, no paid databases. A lightweight proxy for public market data plus a local-first app that runs happily on a free Render instance — and the whole pipeline degrades honestly when a source is unreachable."
            />
            <ul className="space-y-2 text-sm text-muted-foreground font-mono">
              {[
                "Automated multi-source NSE data collection",
                "Dynamic multi-year calendar + special sessions",
                "CE/PE seller-position engine with evidence",
                "Local report & cache management with integrity hashes",
                "Built-in honest backtesting",
              ].map((x) => (
                <li key={x} className="flex items-start gap-2">
                  <span className="text-primary mt-0.5">✓</span> {x}
                </li>
              ))}
            </ul>
          </Reveal>
          <Reveal delay={150}>
            <div className="rounded-xl border border-primary/30 bg-card p-7 glow-mint">
              <p className="text-[11px] font-mono uppercase tracking-[0.25em] text-primary">Self-hosted plan</p>
              <p className="font-display text-4xl mt-3">₹0 <span className="text-base text-muted-foreground">/ forever</span></p>
              <p className="text-sm text-muted-foreground mt-3 leading-relaxed">
                Host the proxy on Render's free tier, keep every report and analysis in your own browser. Your
                historical dataset is an exportable file, not a vendor lock-in.
              </p>
              <div className="mt-6 flex flex-col gap-2">
                <Link to="/app"><Button className="w-full font-mono uppercase tracking-wider text-xs min-h-[44px]">Launch the app</Button></Link>
                <p className="text-[11px] font-mono text-muted-foreground text-center mt-1">
                  Deployment walkthrough ships in the repository README.
                </p>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      {/* ------------------------------------------------------ CTA */}
      <section className="max-w-7xl mx-auto px-4 py-20 text-center">
        <Reveal>
          <h2 className="font-display text-3xl md:text-5xl tracking-tight max-w-3xl mx-auto">
            Stop trading blind against positions you can't see.
          </h2>
          <p className="mt-4 text-muted-foreground max-w-xl mx-auto">
            Run today's session, read the evidence, and decide for yourself. If the data can't support a level, the app
            will be the first to tell you.
          </p>
          <Link to="/app" className="inline-block mt-8">
            <Button size="lg" className="font-mono uppercase tracking-wider text-xs min-h-[44px]">Open the dashboard</Button>
          </Link>
        </Reveal>
      </section>

      {/* ------------------------------------------------------ footer */}
      <footer className="border-t border-border">
        <div className="max-w-7xl mx-auto px-4 py-10 grid md:grid-cols-3 gap-8 text-xs text-muted-foreground">
          <div>
            <p className="flex items-center gap-2 text-foreground font-display font-semibold mb-3">
              <span className="w-2 h-2 rounded-sm bg-primary" /> NSE Seller Intelligence
            </p>
            <p className="leading-relaxed">
              Educational analytics tool. Not investment advice. Derivatives trading involves substantial risk of loss.
              Levels are probabilistic inferences, never guarantees.
            </p>
          </div>
          <div className="font-mono leading-relaxed">
            <p className="text-foreground mb-2 uppercase tracking-wider">Data sources (free &amp; public)</p>
            <p>NSE official endpoints · Yahoo Finance · Stooq</p>
            <p className="mt-2">NSE circulars for calendar data</p>
            <p className="mt-2">Availability varies; every source reports its own status in-app.</p>
          </div>
          <div className="font-mono leading-relaxed">
            <p className="text-foreground mb-2 uppercase tracking-wider">Privacy</p>
            <p>Reports and analyses are stored in your browser (IndexedDB).</p>
            <p className="mt-2">The server proxies public data and retains nothing.</p>
            <nav className="mt-3 flex gap-4">
              <Link to="/app" className="hover:text-foreground transition-colors">Dashboard</Link>
              <Link to="/app/storage" className="hover:text-foreground transition-colors">Storage</Link>
              <Link to="/app/backtest" className="hover:text-foreground transition-colors">Backtest</Link>
            </nav>
          </div>
        </div>
      </footer>
    </div>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "up" | "down" }) {
  return (
    <div className="rounded-md border border-border bg-secondary/40 px-3 py-2 min-w-0">
      <p className="text-[9px] font-mono uppercase tracking-[0.18em] text-muted-foreground">{label}</p>
      <p className={`font-display text-sm tabular truncate ${tone === "up" ? "text-up" : tone === "down" ? "text-down" : ""}`}>{value}</p>
      {sub && <p className="text-[10px] font-mono text-muted-foreground">{sub}</p>}
    </div>
  );
}
