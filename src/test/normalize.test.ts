import { describe, expect, it } from "vitest";
import { ddMmmYyyyToIso, normalizeNseOptionChain, normalizeStooqCsv, normalizeYahooChart } from "@/lib/data/normalize";

describe("normalizers", () => {
  it("converts NSE dd-Mmm-yyyy dates", () => {
    expect(ddMmmYyyyToIso("08-Dec-2026")).toBe("2026-12-08");
    expect(() => ddMmmYyyyToIso("08/12/2026")).toThrow();
  });

  it("parses an NSE option-chain payload", () => {
    const payload = {
      records: {
        underlyingValue: 24512.4,
        index: { last: 24512.4, prevClose: 24598.5 },
        data: [
          { strikePrice: 24500, expiryDate: "01-Dec-2026", CE: { openInterest: 100000, changeinOpenInterest: 5000, totalTradedVolume: 20000, lastPrice: 12.5, impliedVolatility: 11.2 }, PE: { openInterest: 120000, changeinOpenInterest: -3000, totalTradedVolume: 22000, lastPrice: 10.1, impliedVolatility: 12.1 } },
          { strikePrice: 24600, expiryDate: "01-Dec-2026", CE: { openInterest: 90000, changeinOpenInterest: 4000, totalTradedVolume: 18000, lastPrice: 8.2 }, PE: null },
          { strikePrice: 24500, expiryDate: "29-Dec-2026", CE: { openInterest: 50000, changeinOpenInterest: 1000, totalTradedVolume: 9000, lastPrice: 15.2 }, PE: { openInterest: 60000, changeinOpenInterest: 2000, totalTradedVolume: 10000, lastPrice: 18.3 } },
        ],
      },
    };
    const snap = normalizeNseOptionChain(payload, "2026-11-24");
    expect(snap.spot).toBe(24512.4);
    expect(snap.chains.length).toBe(2);
    expect(snap.chains[0].expiry).toBe("2026-12-01");
    expect(snap.chains[0].rows.length).toBe(2);
    expect(snap.chains[1].isWeekly).toBe(false);
    expect(snap.spotChange).toBeLessThan(0);
  });

  it("rejects malformed NSE payloads", () => {
    expect(() => normalizeNseOptionChain({}, "2026-11-24")).toThrow();
    expect(() => normalizeNseOptionChain({ records: { data: [{ strikePrice: 1, expiryDate: "01-Dec-2026" }] } }, "2026-11-24")).toThrow();
  });

  it("skips Yahoo null rows (holidays) instead of fabricating bars", () => {
    const payload = {
      chart: {
        result: [
          {
            timestamp: [1733011200, 1733097600, 1733184000],
            indicators: { quote: [{ open: [1, null, 3], high: [2, null, 4], low: [0.5, null, 2.5], close: [1.5, null, 3.5], volume: [10, null, 30] }] },
          },
        ],
      },
    };
    const bars = normalizeYahooChart(payload);
    expect(bars.length).toBe(2);
    expect(bars.map((b) => b.close)).toEqual([1.5, 3.5]);
  });

  it("parses stooq CSV", () => {
    const csv = "Date,Open,High,Low,Close,Volume\n2026-11-20,24500,24600,24480,24590,123\n2026-11-21,24590,24610,24520,24550,456\n";
    const bars = normalizeStooqCsv(csv);
    expect(bars.length).toBe(2);
    expect(bars[0].date).toBe("2026-11-20");
    expect(bars[1].close).toBe(24550);
  });
});
