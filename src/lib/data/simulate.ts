import type { DailyBar, ExpiryChain, IndexDaily, OptionChainSnapshot, StrikeRow } from "@/lib/types";
import { relevantExpiries } from "@/lib/calendar/expiry";
import { classifyDate, type CalendarAdapter } from "@/lib/calendar/calendarService";

/**
 * SIMULATED DATA GENERATOR — for UI testing and pipeline verification only.
 *
 * Every artifact it produces flows through the exact same engine as real data,
 * but is mathematically synthetic (seeded by the date string). The UI is
 * required to watermark it as SIMULATED everywhere, and backtests exclude
 * simulated sessions from validation claims. It exists so the product is fully
 * exercisable when every live source is blocked — never to be mistaken for
 * real market data.
 */

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round50 = (n: number) => Math.round(n / 50) * 50;

export function simulateSpot(tradingDate: string): number {
  const rnd = mulberry32(hashString("spot:" + tradingDate));
  return 23500 + Math.floor(rnd() * 2000);
}

function makeChain(expiry: string, isWeekly: boolean, spot: number, rng: () => number): ExpiryChain {
  const step = 50;
  const nStrikes = 45;
  const atm = round50(spot);
  const first = atm - step * Math.floor(nStrikes / 2);

  // Deterministic walls: 1-2 CE walls above, 2 PE walls below.
  const ceWall1 = atm + step * (2 + Math.floor(rng() * 4));
  const ceWall2 = atm + step * (6 + Math.floor(rng() * 5));
  const peWall1 = atm - step * (2 + Math.floor(rng() * 4));
  const peWall2 = atm - step * (6 + Math.floor(rng() * 5));
  const dte = Math.max(0, Math.round((Date.parse(expiry) - Date.parse(spotDatePlaceholder)) / 86400000));
  const thetaDecay = 1 / (1 + dte * 0.08);
  const scale = (isWeekly ? 1 : 0.45) * (0.35 + 0.65 * thetaDecay);

  const rows: StrikeRow[] = [];
  for (let i = 0; i < nStrikes; i++) {
    const strike = first + i * step;
    const dist = Math.abs(strike - spot) / spot;

    const ceWallBoost = strike === ceWall1 ? 9 : strike === ceWall2 ? 5 : 1;
    const peWallBoost = strike === peWall1 ? 9 : strike === peWall2 ? 5 : 1;

    const ceBase = 1.4e6 * scale * Math.exp(-dist * 22) * ceWallBoost * (0.6 + rng() * 0.8);
    const peBase = 1.4e6 * scale * Math.exp(-dist * 22) * peWallBoost * (0.6 + rng() * 0.8);

    const ceChange = (strike === ceWall1 ? 1 : strike === ceWall2 ? 0.5 : 0.1) * ceBase * 0.35 * (rng() - 0.35) * 2;
    const peChange = (strike === peWall1 ? 1 : strike === peWall2 ? 0.5 : 0.1) * peBase * 0.35 * (rng() - 0.35) * 2;

    rows.push({
      strike,
      ce: {
        oi: Math.round(ceBase),
        changeInOi: Math.round(ceChange),
        volume: Math.round(ceBase * (0.4 + rng() * 1.2)),
        lastPrice: Math.max(0.5, (spot - strike > 0 ? spot - strike : 0) * 0.9 * thetaDecay + rng() * 4),
        iv: 11 + rng() * 6,
        change: null,
      },
      pe: {
        oi: Math.round(peBase),
        changeInOi: Math.round(peChange),
        volume: Math.round(peBase * (0.4 + rng() * 1.2)),
        lastPrice: Math.max(0.5, (strike - spot > 0 ? strike - spot : 0) * 0.9 * thetaDecay + rng() * 4),
        iv: 12 + rng() * 6,
        change: null,
      },
    });
  }
  return { expiry, isWeekly, rows };
}

// Date.parse needs a reference date for DTE — set per snapshot below.
let spotDatePlaceholder = "2026-01-01";

export function simulateSnapshot(tradingDate: string, expiries: string[]): OptionChainSnapshot {
  const rng = mulberry32(hashString("chain:" + tradingDate));
  const spot = simulateSpot(tradingDate);
  spotDatePlaceholder = tradingDate;
  const prevClose = spot * (1 + (rng() - 0.5) * 0.012);
  const chains = expiries.slice(0, 4).map((e, i) => makeChain(e, i === 0, spot, mulberry32(hashString("chain:" + tradingDate + ":" + e))));
  return {
    symbol: "NIFTY",
    tradingDate,
    spot,
    spotChange: ((spot - prevClose) / prevClose) * 100,
    chains,
    source: "nse", // shape-compatible; the snapshot is flagged at the analysis layer
    fetchedAt: new Date().toISOString(),
  };
}

export function simulateDaily(tradingDate: string): IndexDaily {
  const rng = mulberry32(hashString("daily:" + tradingDate));
  const close = simulateSpot(tradingDate);
  const open = close * (1 + (rng() - 0.5) * 0.004);
  const high = Math.max(open, close) * (1 + rng() * 0.0038);
  const low = Math.min(open, close) * (1 - rng() * 0.0038);
  const bar: DailyBar = { date: tradingDate, open, high, low, close, volume: 8e7 + Math.floor(rng() * 4e7) };

  // Previous session: deterministic walk backwards.
  const prevRng = mulberry32(hashString("daily:prev:" + tradingDate));
  const prevClose = close * (1 + (prevRng() - 0.5) * 0.009);
  const prevOpen = prevClose * (1 + (prevRng() - 0.5) * 0.004);
  const prevBar: DailyBar = {
    date: "prev",
    open: prevOpen,
    high: Math.max(prevOpen, prevClose) * (1 + prevRng() * 0.003),
    low: Math.min(prevOpen, prevClose) * (1 - prevRng() * 0.003),
    close: prevClose,
    volume: 8e7,
  };
  return { symbol: "NIFTY", tradingDate, bar, prevBar: { ...prevBar, date: "prev" }, source: "stooq", fetchedAt: new Date().toISOString() };
}

/** Build the full simulated session bundle for a trading date. */
export async function simulateSession(tradingDate: string, calendarAdapter: CalendarAdapter) {
  const expiries = await relevantExpiries(tradingDate, async (iso) => {
    const { info } = await classifyDate(iso, calendarAdapter);
    return { trading: info.kind === "trading" || info.kind === "special", holiday: info.kind === "holiday" };
  });
  const snapshot = simulateSnapshot(tradingDate, expiries);
  const daily = simulateDaily(tradingDate);
  return { snapshot, daily, simulated: true as const };
}
