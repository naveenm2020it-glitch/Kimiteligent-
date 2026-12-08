import type {
  CalendarYear,
  DailyBar,
  SessionAnalysis,
  StorageStats,
  StoredReport,
} from "@/lib/types";
import { formatBytes, idb, requestPersistentStorage, sha256Hex, storageEstimate } from "./db";

/**
 * Repository — the only module that touches IndexedDB stores directly.
 * Categories are deleted independently: clearing processed cache never
 * touches original reports, per the spec.
 */

export const repository = {
  // -- reports --------------------------------------------------------------
  async saveReport(r: StoredReport): Promise<void> {
    await idb.put("reports", r);
  },
  async getReport(hash: string): Promise<StoredReport | undefined> {
    return idb.get("reports", hash);
  },
  async reports(): Promise<StoredReport[]> {
    const all = await idb.all<StoredReport>("reports");
    return all.sort((a, b) => b.downloadedAt.localeCompare(a.downloadedAt));
  },
  async deleteReport(hash: string): Promise<void> {
    await idb.del("reports", hash);
  },
  async deleteReportsByDate(date: string): Promise<number> {
    const all = await this.reports();
    const targets = all.filter((r) => r.tradingDate === date);
    await Promise.all(targets.map((r) => idb.del("reports", r.hash)));
    return targets.length;
  },
  async deleteReportsByYear(year: number): Promise<number> {
    const all = await this.reports();
    const targets = all.filter((r) => r.tradingDate.startsWith(String(year)));
    await Promise.all(targets.map((r) => idb.del("reports", r.hash)));
    return targets.length;
  },
  async deleteReports(hashes: string[]): Promise<void> {
    await Promise.all(hashes.map((h) => idb.del("reports", h)));
  },
  async clearReports(): Promise<void> {
    await idb.clear("reports");
  },

  // -- analyses (analytical results / prediction history) --------------------
  async saveAnalysis(a: SessionAnalysis): Promise<void> {
    await idb.put("analyses", a);
  },
  async analyses(): Promise<SessionAnalysis[]> {
    const all = await idb.all<SessionAnalysis>("analyses");
    return all.sort((a, b) => b.tradingDate.localeCompare(a.tradingDate));
  },
  async analysis(id: string): Promise<SessionAnalysis | undefined> {
    return idb.get("analyses", id);
  },
  async deleteAnalysis(id: string): Promise<void> {
    await idb.del("analyses", id);
  },
  async deleteAnalysesByDate(date: string): Promise<number> {
    const all = await this.analyses();
    const targets = all.filter((a) => a.tradingDate === date);
    await Promise.all(targets.map((a) => idb.del("analyses", a.id)));
    return targets.length;
  },
  async deleteAnalyses(ids: string[]): Promise<void> {
    await Promise.all(ids.map((i) => idb.del("analyses", i)));
  },
  async clearAnalyses(): Promise<void> {
    await idb.clear("analyses");
  },

  // -- processed market data -------------------------------------------------
  async saveProcessed(key: string, tradingDate: string, modelVersion: string, payload: unknown): Promise<void> {
    await idb.put("processed", { key, category: "processed", tradingDate, modelVersion, createdAt: new Date().toISOString(), payload });
  },
  async processed(key: string): Promise<unknown> {
    const rec = await idb.get<{ payload: unknown }>("processed", key);
    return rec?.payload;
  },
  async clearProcessed(): Promise<void> {
    await idb.clear("processed");
  },

  // -- prices (for backtesting) ----------------------------------------------
  async saveBars(bars: DailyBar[]): Promise<number> {
    await Promise.all(bars.map((b) => idb.put("prices", b)));
    return bars.length;
  },
  async bars(): Promise<DailyBar[]> {
    const all = await idb.all<DailyBar>("prices");
    return all.sort((a, b) => a.date.localeCompare(b.date));
  },
  async clearPrices(): Promise<void> {
    await idb.clear("prices");
  },

  // -- calendar cache ---------------------------------------------------------
  async saveCalendarYear(c: CalendarYear): Promise<void> {
    await idb.put("calendar", c);
  },
  async calendarYear(year: number): Promise<CalendarYear | undefined> {
    return idb.get("calendar", year);
  },
  async calendarYears(): Promise<CalendarYear[]> {
    const all = await idb.all<CalendarYear>("calendar");
    return all.sort((a, b) => a.year - b.year);
  },
  async clearCalendar(): Promise<void> {
    await idb.clear("calendar");
  },

  // -- stats / maintenance ----------------------------------------------------
  async stats(): Promise<StorageStats> {
    const [estimate, reports, analyses] = await Promise.all([storageEstimate(), this.reports(), this.analyses()]);
    const reportBytes = reports.reduce((a, r) => a + r.sizeBytes, 0);
    return {
      usageBytes: estimate.usage,
      quotaBytes: estimate.quota,
      persistent: (await storageEstimate(), navigator.storage?.persisted ? await navigator.storage.persisted() : false),
      reportCount: reports.length,
      reportBytes,
      cachedDates: [...new Set(analyses.map((a) => a.tradingDate))].sort(),
      analysisCount: analyses.length,
    };
  },

  async ensurePersistent(): Promise<boolean> {
    return requestPersistentStorage();
  },

  /**
   * Full local backup: original reports + analyses + calendar cache + prices.
   * Returns a JSON blob the user can download and later re-import.
   */
  async exportBackup(): Promise<Blob> {
    const [reports, analyses, calendar, prices] = await Promise.all([
      this.reports(),
      this.analyses(),
      this.calendarYears(),
      this.bars(),
    ]);
    const backup = {
      format: "nse-seller-intelligence-backup",
      version: 1,
      exportedAt: new Date().toISOString(),
      reports: reports.map(({ payload, ...meta }) => ({ ...meta, payload })),
      analyses,
      calendar,
      prices,
    };
    return new Blob([JSON.stringify(backup)], { type: "application/json" });
  },

  /** Re-import a backup produced by exportBackup. Returns counts. */
  async importBackup(json: unknown): Promise<{ reports: number; analyses: number; calendar: number; prices: number }> {
    const b = json as {
      format?: string;
      reports?: StoredReport[];
      analyses?: SessionAnalysis[];
      calendar?: CalendarYear[];
      prices?: DailyBar[];
    };
    if (b?.format !== "nse-seller-intelligence-backup") throw new Error("Not a recognized backup file.");
    let reports = 0;
    for (const r of b.reports ?? []) {
      await idb.put("reports", r);
      reports++;
    }
    let analyses = 0;
    for (const a of b.analyses ?? []) {
      await idb.put("analyses", a);
      analyses++;
    }
    let calendar = 0;
    for (const c of b.calendar ?? []) {
      await idb.put("calendar", c);
      calendar++;
    }
    let prices = 0;
    for (const p of b.prices ?? []) {
      await idb.put("prices", p);
      prices++;
    }
    return { reports, analyses, calendar, prices };
  },

  /** Rebuild processed cache from retained original reports (by re-running the pipeline). */
  async hashesOfReports(): Promise<Map<string, string>> {
    const all = await this.reports();
    return new Map(all.map((r) => [r.hash, r.tradingDate]));
  },

  // -- event log (data collection + processing journal) -----------------------
  async logEvent(level: "info" | "warn" | "error", message: string): Promise<void> {
    const rec = await idb.get<{ key: string; events: { at: string; level: string; message: string }[] }>("meta", "eventlog");
    const events = [...(rec?.events ?? []), { at: new Date().toISOString(), level, message }].slice(-300);
    await idb.put("meta", { key: "eventlog", events });
  },
  async events(): Promise<{ at: string; level: string; message: string }[]> {
    const rec = await idb.get<{ key: string; events: { at: string; level: string; message: string }[] }>("meta", "eventlog");
    return (rec?.events ?? []).slice().reverse();
  },
  async clearEvents(): Promise<void> {
    await idb.del("meta", "eventlog");
  },
};

export { formatBytes, sha256Hex };
