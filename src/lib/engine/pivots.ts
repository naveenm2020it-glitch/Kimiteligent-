import type { DailyBar } from "@/lib/types";

/** Classic floor-trader pivots from the previous session's OHLC. */
export interface Pivots {
  p: number;
  s1: number;
  s2: number;
  r1: number;
  r2: number;
}

export function floorPivots(bar: DailyBar): Pivots {
  const p = (bar.high + bar.low + bar.close) / 3;
  return {
    p,
    s1: 2 * p - bar.high,
    s2: p - (bar.high - bar.low),
    r1: 2 * p - bar.low,
    r2: p + (bar.high - bar.low),
  };
}
