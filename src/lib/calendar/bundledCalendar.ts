import type { CalendarYear } from "@/lib/types";

/**
 * Bundled calendar snapshot — a VERSIONED DATA FILE, not a hardcoded rule.
 *
 * The spec forbids hardcoded holiday arrays inside application logic. This file
 * is the seeded dataset for the versioned calendar data service: it carries its
 * own source metadata, is refreshed from official NSE publications whenever the
 * live endpoint is reachable, and is clearly labelled as a bundled snapshot in
 * the UI. Analyse only uses a year after the live service has verified it (or
 * this snapshot exists and is accepted by the user).
 *
 * Source: NSE Capital Market Segment circular NSE/CMTR/71775 dated 12-Dec-2025
 * ("Trading holidays for the calendar year 2026") and the NSE market-timings
 * page. Debt-segment-only holidays (e.g. Chhatrapati Shivaji Maharaj Jayanti,
 * Gudi Padwa, Annual Bank Closing, Id-E-Milad) are intentionally excluded —
 * they do not affect the equity/F&O segment.
 *
 * Muhurat trading on Sunday 08-Nov-2026 (Diwali Laxmi Pujan) was announced in
 * the same circular; session timings are notified separately, so hours = null.
 */
export const BUNDLED_CALENDAR: CalendarYear[] = [
  {
    year: 2026,
    version: 1,
    source: "NSE/CMTR/71775 (12-Dec-2025) + nseindia.in market-timings page",
    sourceUrl: "https://nsearchives.nseindia.com/content/circulars/CMTR71775.pdf",
    publishedAt: "2025-12-12",
    retrievedAt: "2026-01-05",
    isBundledSnapshot: true,
    holidays: [
      { date: "2026-01-15", description: "Municipal Corporation Election - Maharashtra" },
      { date: "2026-01-26", description: "Republic Day" },
      { date: "2026-03-03", description: "Holi" },
      { date: "2026-03-26", description: "Shri Ram Navami" },
      { date: "2026-03-31", description: "Shri Mahavir Jayanti" },
      { date: "2026-04-03", description: "Good Friday" },
      { date: "2026-04-14", description: "Dr. Baba Saheb Ambedkar Jayanti" },
      { date: "2026-05-01", description: "Maharashtra Day" },
      { date: "2026-05-28", description: "Bakri Id" },
      { date: "2026-06-26", description: "Muharram" },
      { date: "2026-09-14", description: "Ganesh Chaturthi" },
      { date: "2026-10-02", description: "Mahatma Gandhi Jayanti" },
      { date: "2026-10-20", description: "Dussehra" },
      { date: "2026-11-10", description: "Diwali-Balipratipada" },
      { date: "2026-11-24", description: "Prakash Gurpurb Sri Guru Nanak Dev" },
      { date: "2026-12-25", description: "Christmas" },
    ],
    specialSessions: [
      {
        date: "2026-11-08",
        description: "Muhurat Trading (Diwali Laxmi Pujan) — Sunday session",
        hours: null, // timings notified separately via circular
      },
    ],
  },
];

export const BUNDLED_CALENDAR_NOTE =
  "Bundled snapshot from official NSE circulars. The app refreshes this data from " +
  "NSE at runtime whenever the live endpoint is reachable; years without a " +
  "snapshot and without a successful live fetch are reported as UNVERIFIED, " +
  "never assumed to be trading days.";
