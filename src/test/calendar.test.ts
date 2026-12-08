import { describe, expect, it } from "vitest";
import { classifyDate, getCalendarYear, isClearingOnlyHoliday, nextTradingSession, type CalendarAdapter } from "@/lib/calendar/calendarService";
import type { CalendarYear } from "@/lib/types";

/** Adapter with no network and no cache → exercises the bundled snapshot path. */
const offlineAdapter = (): CalendarAdapter => ({
  fetchLive: async () => null,
  getCached: async () => undefined,
  putCached: async () => {},
});

/** Adapter that serves a live year (e.g. fetched from NSE by the proxy). */
const liveAdapter = (holidays: { date: string; description: string }[]): CalendarAdapter => {
  const store = new Map<number, CalendarYear>();
  return {
    fetchLive: async () => ({ holidays, sourceUrl: "test://nse" }),
    getCached: async (y) => store.get(y),
    putCached: async (c) => void store.set(c.year, c),
  };
};

describe("calendar service", () => {
  it("classifies weekends without any calendar data", async () => {
    const { info } = await classifyDate("2026-12-05", offlineAdapter()); // Saturday
    expect(info.kind).toBe("weekend");
  });

  it("classifies a 2026 holiday from the bundled snapshot", async () => {
    const { info, calendar } = await classifyDate("2026-03-03", offlineAdapter()); // Holi 2026
    expect(info.kind).toBe("holiday");
    expect(info.description).toBe("Holi");
    expect(calendar?.isBundledSnapshot).toBe(true);
  });

  it("classifies the 2026 Muhurat Sunday as a special session", async () => {
    const { info } = await classifyDate("2026-11-08", offlineAdapter());
    expect(info.kind).toBe("special");
    expect(info.description).toContain("Muhurat");
  });

  it("treats a debt-segment-only holiday as NOT a trading holiday", async () => {
    expect(isClearingOnlyHoliday("Annual Bank Closing")).toBe(true);
    const live = liveAdapter([
      { date: "2026-04-01", description: "Annual Bank Closing" },
      { date: "2026-04-03", description: "Good Friday" },
    ]);
    const apr1 = await classifyDate("2026-04-01", live);
    expect(apr1.info.kind).toBe("trading"); // equity/F&O trades on bank closing
    const apr3 = await classifyDate("2026-04-03", live);
    expect(apr3.info.kind).toBe("holiday");
  });

  it("reports unverified for years with no live data and no snapshot", async () => {
    const { info } = await classifyDate("2023-07-14", offlineAdapter());
    expect(info.kind).toBe("unverified");
    expect(info.verified).toBe(false);
  });

  it("never assumes the next weekday is a trading day after an unverified date", async () => {
    const next = await nextTradingSession("2023-07-14", offlineAdapter());
    expect(next).toBeNull();
  });

  it("skips holidays when computing the next session (2026 snapshot)", async () => {
    // 2026-03-03 is Holi (Tuesday). Next session after Monday 2026-03-02 is Wednesday 2026-03-04.
    const next = await nextTradingSession("2026-03-02", offlineAdapter());
    expect(next?.date).toBe("2026-03-04");
    expect(next?.verified).toBe(true);
  });

  it("refuses to invent far-future calendars", async () => {
    const year = await getCalendarYear(new Date().getFullYear() + 5, liveAdapter([]));
    expect(year).toBeNull();
  });

  it("live fetch wins over the bundled snapshot and is versioned", async () => {
    const { calendar } = await classifyDate("2026-03-03", liveAdapter([{ date: "2026-03-03", description: "Holi (live)" }]));
    expect(calendar?.isBundledSnapshot).toBe(false);
    expect(calendar?.version).toBe(1);
  });
});
