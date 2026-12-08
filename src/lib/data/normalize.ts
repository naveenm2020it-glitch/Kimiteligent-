import type {
  DailyBar,
  ExpiryChain,
  IndexDaily,
  OptionChainSnapshot,
  StrikeRow,
} from "@/lib/types";

/**
 * Normalizers: each upstream speaks a different dialect. Every normalizer
 * either returns a validated snapshot or throws — the orchestrator treats a
 * throw as "source unavailable", never as empty data.
 */

export function todayIso(): string {
  // NSE trading dates are India-local; derive the local date in Asia/Kolkata.
  return new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }))
    .toISOString()
    .slice(0, 10);
}

// ---------------------------------------------------------------------------
// NSE official option chain
// ---------------------------------------------------------------------------

/* eslint-disable @typescript-eslint/no-explicit-any */

export function normalizeNseOptionChain(json: any, tradingDate: string): OptionChainSnapshot {
  const rows: any[] = json?.records?.data;
  if (!Array.isArray(rows) || rows.length === 0) throw new Error("NSE option chain payload has no records.data");
  const spot: number = Number(json?.records?.underlyingValue ?? json?.records?.index?.last);
  if (!Number.isFinite(spot) || spot <= 0) throw new Error("NSE option chain missing underlyingValue");

  const expiryMap = new Map<string, StrikeRow[]>();
  for (const r of rows) {
    const strike = Number(r.strikePrice);
    const expiry: string = r.expiryDate; // "05-Dec-2025"
    if (!Number.isFinite(strike) || !expiry) continue;
    const isoExpiry = ddMmmYyyyToIso(expiry);
    const ce = r.CE
      ? {
          oi: Number(r.CE.openInterest ?? 0),
          changeInOi: Number(r.CE.changeinOpenInterest ?? 0),
          volume: Number(r.CE.totalTradedVolume ?? 0),
          lastPrice: Number(r.CE.lastPrice ?? 0),
          iv: r.CE.impliedVolatility != null ? Number(r.CE.impliedVolatility) : null,
          change: r.CE.change != null ? Number(r.CE.change) : null,
        }
      : null;
    const pe = r.PE
      ? {
          oi: Number(r.PE.openInterest ?? 0),
          changeInOi: Number(r.PE.changeinOpenInterest ?? 0),
          volume: Number(r.PE.totalTradedVolume ?? 0),
          lastPrice: Number(r.PE.lastPrice ?? 0),
          iv: r.PE.impliedVolatility != null ? Number(r.PE.impliedVolatility) : null,
          change: r.PE.change != null ? Number(r.PE.change) : null,
        }
      : null;
    if (!expiryMap.has(isoExpiry)) expiryMap.set(isoExpiry, []);
    expiryMap.get(isoExpiry)!.push({ strike, ce, pe });
  }

  const expiries = [...expiryMap.keys()].sort();
  if (expiries.length === 0) throw new Error("NSE option chain had rows but no usable expiries");

  const prevClose: number | null = json?.records?.index?.prevClose != null ? Number(json.records.index.prevClose) : null;
  const spotChange = prevClose ? ((spot - prevClose) / prevClose) * 100 : null;

  const chains: ExpiryChain[] = expiries.map((expiry) => ({
    expiry,
    isWeekly: expiry === expiries[0],
    rows: expiryMap.get(expiry)!.sort((a, b) => a.strike - b.strike),
  }));

  return {
    symbol: "NIFTY",
    tradingDate,
    spot,
    spotChange,
    chains,
    source: "nse",
    fetchedAt: new Date().toISOString(),
  };
}

export function ddMmmYyyyToIso(s: string): string {
  // "05-Dec-2025" -> "2025-12-05"
  const m = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(s.trim());
  if (!m) throw new Error(`bad NSE date: ${s}`);
  const months: Record<string, string> = {
    Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06",
    Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12",
  };
  const mm = months[m[2]];
  if (!mm) throw new Error(`bad month in NSE date: ${s}`);
  return `${m[3]}-${mm}-${m[1]}`;
}

// ---------------------------------------------------------------------------
// Yahoo Finance
// ---------------------------------------------------------------------------

export function normalizeYahooChart(json: any): DailyBar[] {
  const result = json?.chart?.result?.[0];
  const timestamps: number[] = result?.timestamp;
  const quote = result?.indicators?.quote?.[0];
  if (!Array.isArray(timestamps) || !quote) throw new Error("Yahoo chart payload missing series");
  const closes: number[] = quote.close;
  const out: DailyBar[] = [];
  timestamps.forEach((ts, i) => {
    const c = closes?.[i];
    if (c == null) return; // Yahoo pads holidays with nulls — skip, never fabricate
    out.push({
      date: new Date(ts * 1000).toISOString().slice(0, 10),
      open: Number(quote.open?.[i]),
      high: Number(quote.high?.[i]),
      low: Number(quote.low?.[i]),
      close: Number(c),
      volume: quote.volume?.[i] != null ? Number(quote.volume[i]) : null,
    });
  });
  if (out.length === 0) throw new Error("Yahoo chart series empty after filtering nulls");
  return out;
}

export function normalizeYahooOptions(json: any, tradingDate: string): OptionChainSnapshot {
  const result = json?.optionChain?.result?.[0];
  const quote = result?.quote;
  const options: any[] = result?.options;
  if (!quote || !Array.isArray(options) || options.length === 0) throw new Error("Yahoo options payload missing chains");

  const spot = Number(quote.regularMarketPrice ?? 0);
  if (!Number.isFinite(spot) || spot <= 0) throw new Error("Yahoo options missing regularMarketPrice");
  const prevClose = Number(quote.regularMarketPreviousClose ?? quote.chartPreviousClose ?? 0) || null;
  const spotChange = prevClose ? ((spot - prevClose) / prevClose) * 100 : null;

  const chains: ExpiryChain[] = options.map((exp) => {
    const isoExpiry = new Date(exp.expiration * 1000).toISOString().slice(0, 10);
    const strikeMap = new Map<number, StrikeRow>();
    const push = (side: "CE" | "PE", c: any) => {
      const strike = Number(c.strike);
      if (!Number.isFinite(strike)) return;
      if (!strikeMap.has(strike)) strikeMap.set(strike, { strike, ce: null, pe: null });
      const q = {
        oi: Number(c.openInterest ?? 0),
        changeInOi: 0, // Yahoo does not provide ΔOI — limitation is surfaced
        volume: Number(c.volume ?? 0),
        lastPrice: Number(c.lastPrice ?? 0),
        iv: c.impliedVolatility != null ? Number(c.impliedVolatility) : null,
        change: null,
      };
      if (side === "CE") strikeMap.get(strike)!.ce = q;
      else strikeMap.get(strike)!.pe = q;
    };
    (exp.calls || []).forEach((c: any) => push("CE", c));
    (exp.puts || []).forEach((c: any) => push("PE", c));
    return {
      expiry: isoExpiry,
      isWeekly: false, // Yahoo exposes multiple expiries without weekly flags; nearest is treated as weekly by caller
      rows: [...strikeMap.values()].sort((a, b) => a.strike - b.strike),
    };
  });
  chains.sort((a, b) => a.expiry.localeCompare(b.expiry));
  if (chains.length > 0) chains[0].isWeekly = true;
  if (chains.length === 0) throw new Error("Yahoo options produced no expiries");
  return { symbol: "NIFTY", tradingDate, spot, spotChange, chains, source: "yahoo", fetchedAt: new Date().toISOString() };
}

// ---------------------------------------------------------------------------
// Stooq CSV
// ---------------------------------------------------------------------------

export function normalizeStooqCsv(csv: string): DailyBar[] {
  const lines = csv.trim().split(/\r?\n/);
  if (lines.length < 2) throw new Error("Stooq CSV empty");
  const out: DailyBar[] = [];
  for (const line of lines.slice(1)) {
    const [date, open, high, low, close, volume] = line.split(",");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) continue;
    out.push({ date, open: Number(open), high: Number(high), low: Number(low), close: Number(close), volume: volume ? Number(volume) : null });
  }
  if (out.length === 0) throw new Error("Stooq CSV had no parseable rows");
  return out;
}

// ---------------------------------------------------------------------------
// NSE holiday master
// ---------------------------------------------------------------------------

export function normalizeNseHolidays(json: any): { date: string; description: string }[] {
  const rows: any[] = Array.isArray(json) ? json : [];
  const out: { date: string; description: string }[] = [];
  for (const r of rows) {
    const iso = ddMmmYyyyToIso(String(r.tradingDate ?? ""));
    const description = String(r.description ?? "Trading holiday");
    out.push({ date: iso, description });
  }
  if (out.length === 0) throw new Error("NSE holiday master returned no rows");
  return out;
}

// ---------------------------------------------------------------------------
// IndexDaily assembly
// ---------------------------------------------------------------------------

export function indexDailyFromBars(bars: DailyBar[], tradingDate: string, source: IndexDaily["source"]): IndexDaily {
  const idx = bars.findIndex((b) => b.date === tradingDate);
  const bar = idx >= 0 ? bars[idx] : bars[bars.length - 1];
  const prevBar = idx > 0 ? bars[idx - 1] : idx === 0 ? null : bars.length > 1 ? bars[bars.length - 2] : null;
  return { symbol: "NIFTY", tradingDate: bar.date, bar, prevBar, source, fetchedAt: new Date().toISOString() };
}
