import type { ExpiryChain, PriceLevel } from "@/lib/types";
import { useMemo, useState } from "react";

/**
 * Hand-rolled SVG charts — terminal fidelity, zero chart-library weight.
 * All values are real numbers from the analysis; axes are labelled.
 */

const CE_COLOR = "#fb2c36";
const PE_COLOR = "#00bb7f";

export function fmtIN(n: number, digits = 0): string {
  return n.toLocaleString("en-IN", { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

export function fmtPct(n: number, digits = 2): string {
  return `${n >= 0 ? "+" : ""}${n.toFixed(digits)}%`;
}

// ---------------------------------------------------------------------------
// OI / ΔOI strike profile
// ---------------------------------------------------------------------------

export function OIProfile({
  chain,
  spot,
  levels,
  height = 460,
}: {
  chain: ExpiryChain;
  spot: number;
  levels: PriceLevel[];
  height?: number;
}) {
  const [mode, setMode] = useState<"oi" | "delta">("oi");

  const { rows, maxVal } = useMemo(() => {
    const nearSpot = chain.rows.filter((r) => Math.abs(r.strike - spot) / spot <= 0.03);
    const list = nearSpot.length >= 11 ? nearSpot : chain.rows.slice(0, 25);
    const value = (r: (typeof list)[number]) =>
      mode === "oi" ? Math.max(r.ce?.oi ?? 0, r.pe?.oi ?? 0) : Math.max(Math.abs(r.ce?.changeInOi ?? 0), Math.abs(r.pe?.changeInOi ?? 0));
    const max = Math.max(...list.map(value), 1);
    return { rows: list, maxVal: max };
  }, [chain, spot, mode]);

  const rowH = Math.min(20, Math.floor(height / rows.length));
  const chartH = rowH * rows.length;
  const midX = 50; // % of width for the strike axis
  const levelRows = levels.filter((l) => rows.some((r) => Math.abs(r.strike - l.price) / spot < 0.032));

  return (
    <div>
      <div className="flex items-center gap-2 mb-3">
        {(["oi", "delta"] as const).map((m) => (
          <button
            key={m}
            onClick={() => setMode(m)}
            className={`px-3 py-1.5 min-h-[44px] md:min-h-0 text-xs font-mono uppercase tracking-wider rounded-md border transition-colors ${
              mode === m ? "border-primary/60 text-primary bg-primary/10" : "border-border text-muted-foreground hover:text-foreground"
            }`}
          >
            {m === "oi" ? "Open interest" : "Change in OI"}
          </button>
        ))}
        <span className="text-xs text-muted-foreground font-mono ml-auto hidden sm:block">
          {chain.expiry} · {chain.isWeekly ? "weekly" : "monthly"}
        </span>
      </div>

      <div className="relative">
        <svg viewBox={`0 0 100 ${chartH}`} className="w-full" style={{ height: chartH }} role="img" aria-label="Open interest profile by strike">
          {/* strike rows */}
          {rows.map((r, i) => {
            const y = i * rowH + rowH / 2;
            const ceVal = mode === "oi" ? (r.ce?.oi ?? 0) : Math.abs(r.ce?.changeInOi ?? 0);
            const peVal = mode === "oi" ? (r.pe?.oi ?? 0) : Math.abs(r.pe?.changeInOi ?? 0);
            const ceW = (ceVal / maxVal) * 44;
            const peW = (peVal / maxVal) * 44;
            const isATM = Math.abs(r.strike - spot) < 25;
            return (
              <g key={r.strike}>
                {isATM && <rect x="0" y={i * rowH} width="100" height={rowH} fill="hsl(163 100% 43% / 0.06)" />}
                <rect x={midX + 9} y={y - rowH * 0.26} width={ceW} height={rowH * 0.52} fill={CE_COLOR} opacity={ceVal > 0 ? 0.8 : 0} rx="1" />
                <rect x={midX - 9 - peW} y={y - rowH * 0.26} width={peW} height={rowH * 0.52} fill={PE_COLOR} opacity={peVal > 0 ? 0.8 : 0} rx="1" />
                <text x={midX} y={y + rowH * 0.21} textAnchor="middle" fontSize={rowH * 0.58} fill={isATM ? "#e8fff6" : "#9a9a9a"} fontFamily="IBM Plex Mono, monospace">
                  {fmtIN(r.strike)}
                </text>
              </g>
            );
          })}
        </svg>

        {/* spot marker */}
        <div
          className="absolute left-0 right-0 pointer-events-none"
          style={{ top: rows.findIndex((r) => Math.abs(r.strike - spot) < 25) * rowH + rowH / 2 }}
        >
          <div className="relative -translate-y-1/2">
            <div className="border-t border-dashed border-primary/70" />
            <span className="absolute right-0 -top-5 text-[10px] font-mono text-primary bg-background/90 px-1 rounded">SPOT {fmtIN(spot, 2)}</span>
          </div>
        </div>

        {/* level markers */}
        {levelRows.map((l) => {
          const idx = rows.findIndex((r) => Math.abs(r.strike - l.price) / spot < 0.032);
          if (idx < 0) return null;
          return (
            <div key={l.price + l.type} className="absolute left-0 right-0 pointer-events-none" style={{ top: idx * rowH + rowH / 2 }}>
              <div className={`relative -translate-y-1/2 border-t border-dashed ${l.type === "support" ? "border-up/70" : "border-down/70"}`}>
                <span className={`absolute left-0 -top-5 text-[10px] font-mono px-1 rounded bg-background/90 ${l.type === "support" ? "text-up" : "text-down"}`}>
                  {l.type === "support" ? "S" : "R"} {fmtIN(l.price)} · {l.confidence}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex gap-4 mt-2 text-[11px] font-mono text-muted-foreground">
        <span className="flex items-center gap-1.5"><span className="inline-block w-3 h-2" style={{ background: PE_COLOR }} /> PE (puts / support side)</span>
        <span className="flex items-center gap-1.5"><span className="inline-block w-3 h-2" style={{ background: CE_COLOR }} /> CE (calls / resistance side)</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Confidence bar
// ---------------------------------------------------------------------------

export function ConfidenceBar({ value, className = "" }: { value: number; className?: string }) {
  const color = value >= 70 ? "hsl(var(--up))" : value >= 55 ? "hsl(var(--warn))" : "hsl(var(--down))";
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <div className="h-1.5 flex-1 rounded-full bg-secondary overflow-hidden">
        <div className="h-full rounded-full" style={{ width: `${value}%`, background: color }} />
      </div>
      <span className="text-xs font-mono tabular w-8 text-right" style={{ color }}>{value}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sparkline (landing / overview)
// ---------------------------------------------------------------------------

export function Sparkline({ values, width = 120, height = 36, positive }: { values: number[]; width?: number; height?: number; positive?: boolean }) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * width},${height - 3 - ((v - min) / range) * (height - 6)}`).join(" ");
  const up = positive ?? values[values.length - 1] >= values[0];
  const color = up ? PE_COLOR : CE_COLOR;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="inline-block" aria-hidden>
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.5" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// S/R ladder
// ---------------------------------------------------------------------------

export function LevelLadder({ levels, spot }: { levels: PriceLevel[]; spot: number }) {
  const sorted = [...levels].sort((a, b) => b.price - a.price);
  if (sorted.length === 0) return <p className="text-sm text-muted-foreground">No levels generated.</p>;
  const lo = Math.min(...sorted.map((l) => l.price), spot) * 0.998;
  const hi = Math.max(...sorted.map((l) => l.price), spot) * 1.002;
  const pos = (p: number) => ((p - lo) / (hi - lo)) * 100;
  return (
    <div className="relative py-2 font-mono text-xs">
      <div className="relative h-[max(220px,100%)]">
        {sorted.map((l) => (
          <div key={l.price + l.type} className="relative" style={{ marginTop: 14 }}>
            <div className="flex items-center gap-2">
              <span className={`w-14 shrink-0 ${l.type === "support" ? "text-up" : "text-down"}`}>{l.type === "support" ? "SUPPORT" : "RESIST"}</span>
              <span className="tabular text-foreground">{fmtIN(l.price)}</span>
              <span className="text-muted-foreground">{l.strength}</span>
              <span className="ml-auto text-muted-foreground tabular">{fmtPct(l.distancePct)}</span>
            </div>
            <div className="absolute left-0 right-0 top-6 h-px bg-border" />
            <div
              className="absolute top-[21px] h-[3px] rounded-full"
              style={{
                left: `${pos(l.zoneLow)}%`,
                width: `${Math.max(1.5, pos(l.zoneHigh) - pos(l.zoneLow))}%`,
                background: l.type === "support" ? PE_COLOR : CE_COLOR,
                opacity: 0.9,
              }}
            />
          </div>
        ))}
        {/* spot line */}
        <div className="relative mt-8">
          <div className="border-t border-primary/60" />
          <span className="text-primary tabular">NIFTY {fmtIN(spot, 2)}</span>
        </div>
      </div>
    </div>
  );
}
