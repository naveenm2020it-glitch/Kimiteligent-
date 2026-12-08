import { describe, expect, it } from "vitest";
import { expiryWeekdayFor, monthlyExpiry, relevantExpiries, weeklyExpiries } from "@/lib/calendar/expiry";

/** Calendar with no holidays — pure weekday logic. */
const plainCalendar = async () => ({ trading: true, holiday: false });

const noWeekends = (holiday: (iso: string) => boolean) => async (iso: string) => {
  const dow = new Date(iso + "T00:00:00Z").getUTCDay();
  return { trading: dow !== 0 && dow !== 6 && !holiday(iso), holiday: holiday(iso) };
};

describe("expiry rules", () => {
  it("uses Thursday before the 2025-09-01 changeover", () => {
    expect(expiryWeekdayFor("2025-08-28")).toBe(4);
    expect(expiryWeekdayFor("2024-06-13")).toBe(4);
  });

  it("uses Tuesday from 2025-09-01 (SEBI restructuring / FAOP68747)", () => {
    expect(expiryWeekdayFor("2025-09-02")).toBe(2);
    expect(expiryWeekdayFor("2026-12-08")).toBe(2);
  });
});

describe("weekly expiries", () => {
  it("emits weekly candidates in order under the Tuesday regime", async () => {
    const exps = await weeklyExpiries("2026-12-07", 3, noWeekends(() => false)); // Monday
    expect(exps[0]).toBe("2026-12-08");
    expect(exps[1]).toBe("2026-12-15");
    expect(exps[2]).toBe("2026-12-22");
  });

  it("rolls expiry back to the previous trading day when Tuesday is a holiday", async () => {
    const cal = noWeekends((iso) => iso === "2026-12-15");
    const exps = await weeklyExpiries("2026-12-07", 3, cal);
    expect(exps[0]).toBe("2026-12-08"); // normal Tuesday
    expect(exps[1]).toBe("2026-12-14"); // Monday before the holiday Tuesday
    expect(exps[2]).toBe("2026-12-22"); // next normal Tuesday
  });

  it("monthly expiry is the last Tuesday of the month", async () => {
    expect(await monthlyExpiry("2026-12", plainCalendar)).toBe("2026-12-29");
    expect(await monthlyExpiry("2026-06", plainCalendar)).toBe("2026-06-30");
  });

  it("relevantExpiries never returns a holiday", async () => {
    // 2026-12-25 (Friday) is Christmas — an NSE holiday per the 2026 circular.
    const cal = noWeekends((iso) => iso === "2026-12-25");
    const exps = await relevantExpiries("2026-12-21", cal);
    expect(exps.length).toBeGreaterThan(1);
    expect(exps.every((e) => e !== "2026-12-25")).toBe(true);
  });
});
