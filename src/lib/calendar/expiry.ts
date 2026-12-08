/**
 * Dynamic NSE derivatives expiry rules.
 *
 * Verified facts (NSE circulars FAOP66938 / FAOP67338 / FAOP68747, SEBI 2025
 * restructuring):
 *  - NIFTY weekly expiry was Thursday for expiries on/before 2025-08-31.
 *  - From 2025-09-01, NIFTY weekly and monthly expiries moved to Tuesday.
 *  - If the scheduled expiry day is a trading holiday, the expiry moves to the
 *    previous trading day.
 *
 * The rule is date-driven, not year-hardcoded: if NSE changes the weekday again,
 * only the rule table below needs a new entry — never the callers.
 */

export const EXPIRY_RULE_CHANGEOVER = "2025-09-01";

interface ExpiryRule {
  /** Inclusive start date of this rule. */
  from: string;
  weeklyExpiryWeekday: number; // 0=Sun … 4=Thu, 2=Tue
  label: string;
}

const RULES: ExpiryRule[] = [
  { from: "0000-01-01", weeklyExpiryWeekday: 4, label: "Thursday expiry (legacy)" },
  { from: EXPIRY_RULE_CHANGEOVER, weeklyExpiryWeekday: 2, label: "Tuesday expiry (SEBI 2025 restructuring)" },
];

export function expiryWeekdayFor(dateIso: string): number {
  const rule = [...RULES].reverse().find((r) => dateIso >= r.from) ?? RULES[0];
  return rule.weeklyExpiryWeekday;
}

export function expiryRuleLabelFor(dateIso: string): string {
  const rule = [...RULES].reverse().find((r) => dateIso >= r.from) ?? RULES[0];
  return rule.label;
}

/** Accepts "YYYY-MM-DD" or "YYYY-MM" (normalised to the first of the month). */
const norm = (iso: string) => (iso.length === 7 ? iso + "-01" : iso);

export function isoAddDays(iso: string, days: number): string {
  const d = new Date(norm(iso) + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function isoWeekday(iso: string): number {
  return new Date(norm(iso) + "T00:00:00Z").getUTCDay();
}

export function isoMonthEnd(iso: string): string {
  const [y, m] = norm(iso).split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0));
  return last.toISOString().slice(0, 10);
}

/** Most recent weekly-expiry weekday on or before `iso`. */
function lastWeekdayOnOrBefore(iso: string, weekday: number): string {
  let d = iso;
  while (isoWeekday(d) !== weekday) d = isoAddDays(d, -1);
  return d;
}

export interface IsTradingDay {
  (iso: string): Promise<{ trading: boolean; holiday: boolean }> | { trading: boolean; holiday: boolean };
}

/**
 * Weekly expiry dates for the weeks covering [fromIso, fromIso + weeksAhead).
 * Each candidate is rolled back to the previous trading day when it lands on
 * a holiday or weekend. `isTrading` comes from the calendar service so holiday
 * adjustments use the verified calendar, not weekday arithmetic alone.
 */
export async function weeklyExpiries(fromIso: string, weeksAhead: number, isTrading: IsTradingDay): Promise<string[]> {
  const weekday = expiryWeekdayFor(fromIso);
  const first = (() => {
    const d = new Date(norm(fromIso) + "T00:00:00Z");
    const diff = (weekday - d.getUTCDay() + 7) % 7;
    d.setUTCDate(d.getUTCDate() + diff);
    return d.toISOString().slice(0, 10);
  })();
  const out: string[] = [];
  for (let i = 0; i < weeksAhead; i++) {
    let candidate = isoAddDays(first, i * 7);
    while (!(await isTrading(candidate)).trading) candidate = isoAddDays(candidate, -1);
    if (out[out.length - 1] !== candidate) out.push(candidate);
  }
  return out;
}

/** Monthly expiry = last weekly-expiry weekday of the month, holiday-adjusted. */
export async function monthlyExpiry(monthIso: string, isTrading: IsTradingDay): Promise<string> {
  const weekday = expiryWeekdayFor(monthIso);
  let candidate = lastWeekdayOnOrBefore(isoMonthEnd(monthIso), weekday);
  while (!(await isTrading(candidate)).trading) candidate = isoAddDays(candidate, -1);
  return candidate;
}

/**
 * Expiries relevant to a trading date: the current weekly, the next weekly,
 * and the current monthly — all holiday-adjusted, deduped, chronological.
 */
export async function relevantExpiries(tradingDate: string, isTrading: IsTradingDay): Promise<string[]> {
  const set = new Set<string>();
  for (const w of await weeklyExpiries(tradingDate, 3, isTrading)) set.add(w);
  set.add(await monthlyExpiry(tradingDate, isTrading));
  set.add(await monthlyExpiry(isoAddDays(tradingDate, 31), isTrading));
  return [...set].sort();
}

/** True when `expiry` is a monthly (last-weekday-of-month) expiry. */
export async function isMonthlyExpiry(expiry: string, isTrading: IsTradingDay): Promise<boolean> {
  return (await monthlyExpiry(expiry, isTrading)) === expiry;
}
