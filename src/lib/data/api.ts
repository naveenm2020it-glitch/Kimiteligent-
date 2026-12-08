import type { SourceHealth, SourceStatus } from "@/lib/types";

/**
 * Typed client for the local proxy (/api/market/*).
 * Every call reports latency + status so the dashboard can show honest,
 * per-source reliability instead of pretending everything works.
 */

export class ApiError extends Error {
  status: number;
  source: string;
  constructor(status: number, message: string, source: string) {
    super(message);
    this.status = status;
    this.source = source;
  }
}

async function call(path: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(path, { ...init, signal: AbortSignal.timeout(20_000) });
  return res;
}

function statusFrom(res: Response, timedOut: boolean): SourceStatus {
  if (timedOut) return "timeout";
  if (res.status === 403 || res.status === 401) return "blocked";
  if (res.status >= 500) return "error";
  if (!res.ok) return "error";
  return "ok";
}

export const api = {
  async health(): Promise<{ ok: boolean }> {
    const res = await call("/api/health");
    return { ok: res.ok };
  },

  /** Probe all upstreams cheaply and return their current health. */
  async probeSources(): Promise<SourceHealth[]> {
    const probes: { id: SourceHealth["id"]; label: string; path: string; parseJson?: boolean }[] = [
      { id: "nse", label: "NSE official endpoints", path: "/api/market/nse/holidays" },
      { id: "yahoo", label: "Yahoo Finance", path: "/api/market/yahoo/chart?symbol=%5ENSEI&range=5d&interval=1d" },
      { id: "stooq", label: "Stooq daily CSV", path: "/api/market/stooq/daily?s=%5Ensei" },
    ];
    const out: SourceHealth[] = [];
    await Promise.all(
      probes.map(async (p) => {
        const started = Date.now();
        let status: SourceStatus = "untested";
        let detail = "";
        try {
          const res = await call(p.path);
          status = statusFrom(res, false);
          detail = status === "ok" ? "reachable" : `upstream returned HTTP ${res.status}`;
          if (status === "ok" && p.parseJson !== false) {
            try {
              await res.json();
            } catch {
              status = "degraded";
              detail = "reachable but payload did not parse";
            }
          }
        } catch (err) {
          status = err instanceof DOMException && err.name === "TimeoutError" ? "timeout" : "error";
          detail = String((err as Error).message || err);
        }
        const h: SourceHealth = {
          id: p.id,
          label: p.label,
          status,
          detail,
          lastCheckedAt: new Date().toISOString(),
          latencyMs: Date.now() - started,
        };
        out.push(h);
      })
    );
    return out.sort((a, b) => a.id.localeCompare(b.id));
  },

  async nseOptionChain(symbol: string): Promise<Response> {
    return call(`/api/market/nse/option-chain?symbol=${encodeURIComponent(symbol)}`);
  },
  async nseHolidays(): Promise<Response> {
    return call("/api/market/nse/holidays");
  },
  async nseBhavcopy(dateYmd: string): Promise<Response> {
    return call(`/api/market/nse/bhavcopy?date=${dateYmd}`);
  },
  async yahooChart(symbol: string, range = "3mo", interval = "1d"): Promise<Response> {
    return call(`/api/market/yahoo/chart?symbol=${encodeURIComponent(symbol)}&range=${range}&interval=${interval}`);
  },
  async yahooOptions(symbol: string): Promise<Response> {
    return call(`/api/market/yahoo/options?symbol=${encodeURIComponent(symbol)}`);
  },
  async stooqDaily(s: string): Promise<Response> {
    return call(`/api/market/stooq/daily?s=${encodeURIComponent(s)}`);
  },
};
