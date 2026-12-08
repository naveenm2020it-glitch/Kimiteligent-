import type { PriceLevel, SourceHealth } from "@/lib/types";
import { ConfidenceBar, fmtIN } from "@/components/charts";
import { useState } from "react";

/** Small shared terminal bits: banners, pills, level cards, ticker. */

export function SimulatedBanner() {
  return (
    <div className="rounded-md border border-warn/50 bg-warn/10 px-4 py-2.5 text-xs font-mono text-warn" role="alert">
      SIMULATED DATA — this session is synthetically generated for product testing. Not real market data. Do not trade on it.
    </div>
  );
}

export function SourcePill({ health }: { health: SourceHealth }) {
  const map: Record<string, string> = {
    ok: "text-up border-up/40 bg-up/10",
    degraded: "text-warn border-warn/40 bg-warn/10",
    blocked: "text-down border-down/40 bg-down/10",
    timeout: "text-down border-down/40 bg-down/10",
    error: "text-down border-down/40 bg-down/10",
    untested: "text-muted-foreground border-border bg-secondary",
  };
  return (
    <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] font-mono uppercase tracking-wide ${map[health.status]}`} title={health.detail}>
      <span className="w-1.5 h-1.5 rounded-full bg-current" />
      {health.id} {health.status}
    </span>
  );
}

export function LevelCard({ level }: { level: PriceLevel }) {
  const [open, setOpen] = useState(false);
  const isS = level.type === "support";
  return (
    <div className={`rounded-lg border p-4 ${isS ? "border-up/30 bg-up/[0.04]" : "border-down/30 bg-down/[0.04]"}`}>
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <span className={`text-[11px] font-mono uppercase tracking-[0.15em] ${isS ? "text-up" : "text-down"}`}>
          {isS ? "Support" : "Resistance"} · {level.strength}
        </span>
        <span className="font-display text-2xl tabular">{fmtIN(level.price)}</span>
        <span className="text-xs text-muted-foreground font-mono">zone {fmtIN(level.zoneLow)}–{fmtIN(level.zoneHigh)}</span>
        <span className="text-xs text-muted-foreground font-mono ml-auto">{level.distancePct >= 0 ? "+" : ""}{level.distancePct.toFixed(2)}% from spot</span>
      </div>
      <div className="mt-3">
        <ConfidenceBar value={level.confidence} />
      </div>
      <button
        onClick={() => setOpen((o) => !o)}
        className="mt-3 text-xs font-mono text-muted-foreground hover:text-foreground transition-colors min-h-[44px] md:min-h-0 flex items-center gap-1"
        aria-expanded={open}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" className={`transition-transform ${open ? "rotate-90" : ""}`} aria-hidden><path d="M3 1l4 4-4 4" stroke="currentColor" fill="none" strokeWidth="1.5" /></svg>
        Why this level — {level.evidence.length} evidence items
      </button>
      {open && (
        <ul className="mt-2 space-y-1.5 text-xs text-muted-foreground font-mono border-l-2 border-border pl-3">
          {level.evidence.map((e, i) => (
            <li key={i}>
              <span className={e.weight >= 0 ? "text-up" : "text-down"}>{e.weight >= 0 ? "▲" : "▼"}</span> {e.detail}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Ticker({ items }: { items: { label: string; value: string; tone?: "up" | "down" | "warn" | "neutral" }[] }) {
  const doubled = [...items, ...items];
  return (
    <div className="overflow-hidden ticker-mask border-y border-border bg-secondary/40">
      <div className="flex w-max animate-[ticker_38s_linear_infinite] gap-10 px-4 py-2">
        {doubled.map((it, i) => (
          <span key={i} className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-wider whitespace-nowrap">
            <span className="text-muted-foreground">{it.label}</span>
            <span className={it.tone === "up" ? "text-up" : it.tone === "down" ? "text-down" : it.tone === "warn" ? "text-warn" : "text-foreground"}>{it.value}</span>
          </span>
        ))}
      </div>
      <style>{`@keyframes ticker { from { transform: translateX(0); } to { transform: translateX(-50%); } }`}</style>
    </div>
  );
}

export function SectionHeading({ kicker, title, sub }: { kicker: string; title: string; sub?: string }) {
  return (
    <div className="mb-8">
      <p className="text-[11px] font-mono uppercase tracking-[0.25em] text-primary mb-2">{kicker}</p>
      <h2 className="font-display text-3xl md:text-4xl tracking-tight">{title}</h2>
      {sub && <p className="mt-3 text-muted-foreground max-w-2xl leading-relaxed">{sub}</p>}
    </div>
  );
}
