import type {
  CalendarYear,
  DailyBar,
  IndexDaily,
  OptionChainSnapshot,
  SessionAnalysis,
  SourceHealth,
  StoredReport,
} from "@/lib/types";
import { classifyDate, nextTradingSession, type CalendarAdapter } from "@/lib/calendar/calendarService";
import { relevantExpiries } from "@/lib/calendar/expiry";
import { analyzeSession } from "@/lib/engine/analyze";
import { api } from "./api";
import {
  indexDailyFromBars,
  normalizeNseHolidays,
  normalizeNseOptionChain,
  normalizeStooqCsv,
  normalizeYahooChart,
  normalizeYahooOptions,
  todayIso,
} from "./normalize";
import { repository, sha256Hex } from "@/lib/storage/repository";
import { simulateSession } from "./simulate";

/**
 * Data-collection orchestrator.
 *
 * Flow for a session: classify the date (verified calendar) → check the local
 * cache → fetch option chain (NSE → Yahoo) and index daily (Yahoo → Stooq) →
 * validate → store raw reports locally → process → run the engine → cache the
 * analysis. Nothing is fabricated: any failed source is reported and, if the
 * evidence is insufficient, NO prediction is produced.
 */

export interface CollectOptions {
  expiry?: string;
  /** Allow analysis for dates whose calendar year is unverified (user acknowledges). */
  acceptUnverified?: boolean;
  /** Use the clearly-watermarked simulated pipeline (all sources unavailable). */
  simulate?: boolean;
  /** Skip cache and re-fetch. */
  force?: boolean;
}

export interface CollectResult {
  analysis: SessionAnalysis | null;
  snapshot: OptionChainSnapshot | null;
  daily: IndexDaily | null;
  fromCache: boolean;
  simulated: boolean;
  sources: SourceHealth[];
  warnings: string[];
  error: string | null;
}

export const calendarAdapter: CalendarAdapter = {
  async fetchLive(year: number) {
    try {
      const res = await api.nseHolidays();
      if (!res.ok) return null;
      const json = await res.json();
      const holidays = normalizeNseHolidays(json).filter((h) => h.date.startsWith(String(year)));
      return { holidays, sourceUrl: "https://www.nseindia.com/api/holiday-master?type=trading" };
    } catch {
      return null;
    }
  },
  getCached: (year) => repository.calendarYear(year),
  putCached: (c: CalendarYear) => repository.saveCalendarYear(c),
};

/**
 * Bundled-snapshot-only adapter: never touches the network. Used by the
 * simulated pipeline and the landing-page preview so they stay instant even
 * when every live source is unreachable.
 */
export const bundledOnlyAdapter: CalendarAdapter = {
  fetchLive: async () => null,
  getCached: (year) => repository.calendarYear(year),
  putCached: (c: CalendarYear) => repository.saveCalendarYear(c),
};

export async function isTradingCalendar(_iso: string) {
  return async (candidate: string) => {
    const { info } = await classifyDate(candidate, calendarAdapter);
    return { trading: info.kind === "trading" || info.kind === "special", holiday: info.kind === "holiday" };
  };
}

async function storeRawReport(
  name: string,
  source: StoredReport["source"],
  sourceUrl: string,
  tradingDate: string,
  expiry: string | null,
  format: StoredReport["format"],
  payload: string,
  validationNotes: string
): Promise<StoredReport> {
  const hash = await sha256Hex(source + "|" + payload);
  const existing = await repository.getReport(hash);
  if (existing) return existing; // dedupe: identical payload already stored
  const report: StoredReport = {
    hash,
    name,
    source,
    sourceUrl,
    tradingDate,
    expiry,
    format,
    sizeBytes: new Blob([payload]).size,
    downloadedAt: new Date().toISOString(),
    validationStatus: validationNotes ? "valid" : "unvalidated",
    validationNotes,
    processingStatus: "pending",
    payload,
  };
  await repository.saveReport(report);
  return report;
}

async function markProcessed(hash: string): Promise<void> {
  const r = await repository.getReport(hash);
  if (r) await repository.saveReport({ ...r, processingStatus: "processed" });
}

async function fetchOptionChain(tradingDate: string, warnings: string[]): Promise<OptionChainSnapshot | null> {
  // 1) NSE official
  try {
    const res = await api.nseOptionChain("NIFTY");
    if (res.ok) {
      const text = await res.text();
      const snap = normalizeNseOptionChain(JSON.parse(text), tradingDate);
      await storeRawReport(
        `nse-option-chain-nifty-${tradingDate}.json`,
        "nse",
        "https://www.nseindia.com/api/option-chain-indices?symbol=NIFTY",
        tradingDate,
        null,
        "json",
        text,
        "Parsed: records.data present, underlyingValue positive"
      ).then((r) => markProcessed(r.hash));
      await repository.logEvent("info", `NSE option chain fetched for ${tradingDate} (${snap.chains.length} expiries).`);
      return snap;
    }
    warnings.push(`NSE option chain unavailable (HTTP ${res.status}) — ${res.status === 403 ? "NSE is blocking this server's IP range" : "upstream error"}.`);
    await repository.logEvent("warn", `NSE option chain HTTP ${res.status} for ${tradingDate}.`);
  } catch (err) {
    warnings.push(`NSE option chain fetch failed: ${String((err as Error).message || err)}`);
  }

  // 2) Yahoo options fallback
  try {
    const res = await api.yahooOptions("%5ENSEI");
    if (res.ok) {
      const text = await res.text();
      const snap = normalizeYahooOptions(JSON.parse(text), tradingDate);
      snap.chains = snap.chains.filter((c) => c.rows.some((r) => r.ce && r.pe));
      await storeRawReport(
        `yahoo-options-nsei-${tradingDate}.json`,
        "yahoo",
        "https://query2.finance.yahoo.com/v7/finance/options/%5ENSEI",
        tradingDate,
        null,
        "json",
        text,
        "Parsed: optionChain.result present. NOTE: Yahoo does not provide ΔOI — writing signals will be limited."
      ).then((r) => markProcessed(r.hash));
      await repository.logEvent("info", `Yahoo options used for ${tradingDate} (ΔOI unavailable).`);
      return snap;
    }
    warnings.push(`Yahoo options unavailable (HTTP ${res.status}).`);
  } catch (err) {
    warnings.push(`Yahoo options fetch failed: ${String((err as Error).message || err)}`);
  }

  return null;
}

async function fetchDailyBars(tradingDate: string, warnings: string[]): Promise<{ daily: IndexDaily | null; bars: DailyBar[] }> {
  // 1) Yahoo chart
  try {
    const res = await api.yahooChart("%5ENSEI", "6mo", "1d");
    if (res.ok) {
      const text = await res.text();
      const bars = normalizeYahooChart(JSON.parse(text));
      await repository.saveBars(bars);
      await storeRawReport(
        `yahoo-chart-nsei-daily-${tradingDate}.json`,
        "yahoo",
        "https://query1.finance.yahoo.com/v8/finance/chart/%5ENSEI",
        tradingDate,
        null,
        "json",
        text,
        `Parsed: ${bars.length} daily bars`
      ).then((r) => markProcessed(r.hash));
      return { daily: indexDailyFromBars(bars, tradingDate, "yahoo"), bars };
    }
    warnings.push(`Yahoo daily chart unavailable (HTTP ${res.status}).`);
  } catch (err) {
    warnings.push(`Yahoo chart fetch failed: ${String((err as Error).message || err)}`);
  }

  // 2) Stooq CSV fallback (price only)
  try {
    const res = await api.stooqDaily("^nsei");
    if (res.ok) {
      const text = await res.text();
      const bars = normalizeStooqCsv(text);
      await repository.saveBars(bars);
      await storeRawReport(
        `stooq-nsei-daily-${tradingDate}.csv`,
        "stooq",
        "https://stooq.com/q/d/l/?s=%5Ensei&i=d",
        tradingDate,
        null,
        "csv",
        text,
        `Parsed: ${bars.length} daily bars (price only — no option data)`
      ).then((r) => markProcessed(r.hash));
      return { daily: indexDailyFromBars(bars, tradingDate, "stooq"), bars };
    }
    warnings.push(`Stooq daily CSV unavailable (HTTP ${res.status}).`);
  } catch (err) {
    warnings.push(`Stooq fetch failed: ${String((err as Error).message || err)}`);
  }

  return { daily: null, bars: [] };
}

export async function collectSession(tradingDate: string, opts: CollectOptions = {}): Promise<CollectResult> {
  const warnings: string[] = [];
  const empty: CollectResult = { analysis: null, snapshot: null, daily: null, fromCache: false, simulated: false, sources: [], warnings, error: null };

  // -- calendar gate ---------------------------------------------------------
  const { info } = await classifyDate(tradingDate, calendarAdapter);
  if (info.kind === "weekend") return { ...empty, error: `${tradingDate} is a weekend — not a trading session.` };
  if (info.kind === "holiday") return { ...empty, error: `${tradingDate} is an NSE trading holiday${info.description ? ` (${info.description})` : ""}.` };
  if (info.kind === "unverified" && !opts.acceptUnverified && !opts.simulate) {
    return {
      ...empty,
      error:
        "No verified NSE calendar for this year. The app never assumes a weekday is a trading day. " +
        "Retry live calendar retrieval, or explicitly acknowledge the risk.",
      warnings,
    };
  }

  // -- cache check -------------------------------------------------------------
  if (!opts.force) {
    const cached = (await repository.analyses()).find((a) => a.tradingDate === tradingDate && (!opts.expiry || a.expiry === opts.expiry));
    if (cached) {
      const snapshot = (await repository.processed(`snapshot|${tradingDate}`)) as OptionChainSnapshot | null;
      const daily = (await repository.processed(`daily|${tradingDate}`)) as IndexDaily | null;
      return { ...empty, analysis: cached, snapshot, daily, fromCache: true };
    }
  }

  // -- simulated mode -----------------------------------------------------------
  if (opts.simulate) {
    const sim = await simulateSession(tradingDate, bundledOnlyAdapter);
    const analysis = analyzeSession({ snapshot: sim.snapshot, daily: sim.daily, expiry: opts.expiry, nextSession: await nextTradingSession(tradingDate, calendarAdapter) });
    analysis.simulated = true;
    analysis.limitations.unshift("SIMULATED SESSION — synthetic data for pipeline testing only. Not real market data.");
    await repository.saveAnalysis(analysis);
    await repository.saveProcessed(`snapshot|${tradingDate}`, tradingDate, analysis.modelVersion, sim.snapshot);
    await repository.saveProcessed(`daily|${tradingDate}`, tradingDate, analysis.modelVersion, sim.daily);
    await repository.logEvent("warn", `Simulated session generated for ${tradingDate} (watermarked, excluded from validation).`);
    const snapshot = { ...sim.snapshot, source: "stooq" as const };
    return { analysis, snapshot, daily: sim.daily, fromCache: false, simulated: true, sources: [], warnings, error: null };
  }

  // -- live collection -----------------------------------------------------------
  const snapshot = await fetchOptionChain(tradingDate, warnings);
  const { daily } = await fetchDailyBars(tradingDate, warnings);
  const sources = await api.probeSources();

  if (!snapshot) {
    await repository.logEvent("error", `Insufficient data for ${tradingDate}: no option-chain source reachable. No prediction generated.`);
    return {
      ...empty,
      sources,
      error:
        "No option-chain source is reachable right now (NSE blocks most cloud IPs; Yahoo may be down). " +
        "No prediction was generated — the app refuses to invent levels. You can enable the clearly-marked simulated mode to explore the product, or retry later.",
    };
  }

  const next = await nextTradingSession(tradingDate, calendarAdapter);
  try {
    const analysis = analyzeSession({ snapshot, daily, expiry: opts.expiry, nextSession: next });
    await repository.saveAnalysis(analysis);
    await repository.saveProcessed(`snapshot|${tradingDate}`, tradingDate, analysis.modelVersion, snapshot);
    if (daily) await repository.saveProcessed(`daily|${tradingDate}`, tradingDate, analysis.modelVersion, daily);
    await repository.logEvent("info", `Analysis complete for ${tradingDate} expiry ${analysis.expiry}: ${analysis.levels.length} levels (${analysis.levels.filter((l) => l.strength === "strong").length} strong).`);
    return { analysis, snapshot, daily, fromCache: false, simulated: false, sources, warnings, error: null };
  } catch (err) {
    const message = String((err as Error).message || err);
    await repository.logEvent("error", `Analysis failed for ${tradingDate}: ${message}`);
    return { ...empty, snapshot, daily, sources, error: message };
  }
}

/** Convenience: most recent weekday (candidate trading session). */
export function latestCandidateDate(): string {
  let d = todayIso();
  for (let i = 0; i < 10; i++) {
    const dow = new Date(d + "T00:00:00Z").getUTCDay();
    if (dow !== 0 && dow !== 6) return d;
    d = new Date(new Date(d + "T00:00:00Z").getTime() - 86400000).toISOString().slice(0, 10);
  }
  return d;
}

export async function availableExpiries(tradingDate: string): Promise<string[]> {
  const isTrading = await isTradingCalendar(tradingDate);
  return relevantExpiries(tradingDate, isTrading);
}

export { todayIso };
