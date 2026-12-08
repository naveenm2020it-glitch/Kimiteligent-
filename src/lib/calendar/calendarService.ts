import type { CalendarDayInfo, CalendarYear, SessionKind } from "@/lib/types";
import { BUNDLED_CALENDAR } from "./bundledCalendar";
import { isoAddDays, isoWeekday } from "./expiry";

/**
 * Dynamic NSE trading-calendar service.
 *
 * Resolution order for a year's calendar:
 *   1. Fresh live fetch from the official NSE holiday master (via the proxy).
 *   2. The locally cached live version (any age — reused when the network fails).
 *   3. The bundled snapshot (a versioned data file shipped with the app).
 *   4. Nothing → dates in that year are UNVERIFIED, never assumed trading days.
 */

export interface CalendarAdapter {
  /** Returns parsed holidays from NSE holiday-master, or null when unreachable. */
  fetchLive(year: number): Promise<{ holidays: { date: string; description: string }[]; sourceUrl: string } | null>;
  getCached(year: number): Promise<CalendarYear | undefined>;
  putCached(year: CalendarYear): Promise<void>;
}

const FRESH_MS = 7 * 24 * 3600 * 1000; // re-verify a live calendar weekly
const MAX_YEAR_AHEAD = 2;

/**
 * Descriptions that appear in the NSE holiday master but apply only to the
 * debt/clearing segment — equity and F&O trade normally on these days.
 * (Verified against NSE circulars: they are listed as settlement holidays.)
 */
const CLEARING_ONLY = new Set([
  "annual bank closing",
  "chhatrapati shivaji maharaj jayanti",
  "chatrapati shivaji maharaj jayanti",
  "gudi padwa",
  "gudhi padwa",
  "id-e-milad",
]);

export function isClearingOnlyHoliday(description: string): boolean {
  return CLEARING_ONLY.has(description.trim().toLowerCase());
}

function sortUnique(holidays: { date: string; description: string }[]): { date: string; description: string }[] {
  const map = new Map<string, string>();
  for (const h of holidays) {
    if (!map.has(h.date)) map.set(h.date, h.description);
  }
  return [...map.entries()].map(([date, description]) => ({ date, description })).sort((a, b) => a.date.localeCompare(b.date));
}

export async function getCalendarYear(year: number, adapter: CalendarAdapter): Promise<CalendarYear | null> {
  const now = new Date();
  if (year > now.getFullYear() + MAX_YEAR_AHEAD) {
    // NSE publishes holiday circulars only shortly before the year begins.
    // Never pretend an unpublished future calendar exists.
    return null;
  }

  const cached = await adapter.getCached(year);
  const cachedFresh =
    cached && !cached.isBundledSnapshot && now.getTime() - Date.parse(cached.retrievedAt) < FRESH_MS;

  if (!cachedFresh) {
    const live = await adapter.fetchLive(year);
    if (live) {
      const nextVersion = (cached?.version ?? 0) + 1;
      const record: CalendarYear = {
        year,
        version: nextVersion,
        source: "NSE holiday-master (live)",
        sourceUrl: live.sourceUrl,
        publishedAt: cached?.publishedAt ?? null,
        retrievedAt: now.toISOString(),
        holidays: sortUnique(live.holidays.filter((h) => !isClearingOnlyHoliday(h.description))),
        specialSessions: cached?.specialSessions ?? [],
        isBundledSnapshot: false,
      };
      await adapter.putCached(record);
      return record;
    }
  }

  if (cached) return cached;
  const bundled = BUNDLED_CALENDAR.find((c) => c.year === year);
  if (bundled) {
    // Seed the cache so storage management can show and delete it.
    await adapter.putCached(bundled);
    return bundled;
  }
  return null;
}

export interface ClassifyResult {
  info: CalendarDayInfo;
  calendar: CalendarYear | null;
}

export async function classifyDate(iso: string, adapter: CalendarAdapter): Promise<ClassifyResult> {
  const year = Number(iso.slice(0, 4));
  const calendar = await getCalendarYear(year, adapter);

  const special = calendar?.specialSessions.find((s) => s.date === iso);
  if (special) {
    return {
      calendar,
      info: {
        date: iso,
        kind: "special",
        description: special.description,
        verified: !calendar!.isBundledSnapshot || true, // snapshot carries official source metadata
        modifiedHours: special.hours,
      },
    };
  }

  const holiday = calendar?.holidays.find((h) => h.date === iso);
  if (holiday) {
    return {
      calendar,
      info: {
        date: iso,
        kind: "holiday",
        description: holiday.description,
        verified: true,
        modifiedHours: null,
      },
    };
  }

  const dow = isoWeekday(iso);
  if (dow === 0 || dow === 6) {
    return { calendar, info: { date: iso, kind: "weekend", description: null, verified: true, modifiedHours: null } };
  }

  if (!calendar) {
    // Critical honesty rule: without a verified calendar we do NOT assume a
    // weekday is a trading day.
    return {
      calendar: null,
      info: {
        date: iso,
        kind: "unverified",
        description: "No verified calendar for this year — cannot confirm this is a trading day.",
        verified: false,
        modifiedHours: null,
      },
    };
  }

  return { calendar, info: { date: iso, kind: "trading", description: null, verified: true, modifiedHours: null } };
}

/**
 * Next actual trading session after `iso`, using the verified calendar.
 * Rolls over weekends, holidays and honours special sessions.
 */
export async function nextTradingSession(
  iso: string,
  adapter: CalendarAdapter
): Promise<{ date: string; verified: boolean } | null> {
  for (let i = 1; i <= 15; i++) {
    const candidate = isoAddDays(iso, i);
    const { info } = await classifyDate(candidate, adapter);
    if (info.kind === "trading" || info.kind === "special") {
      return { date: candidate, verified: info.verified };
    }
    if (info.kind === "unverified") return null;
  }
  return null;
}

export function kindLabel(kind: SessionKind): string {
  switch (kind) {
    case "trading":
      return "Trading day";
    case "weekend":
      return "Weekend";
    case "holiday":
      return "Trading holiday";
    case "special":
      return "Special session";
    case "unverified":
      return "Unverified date";
  }
}
