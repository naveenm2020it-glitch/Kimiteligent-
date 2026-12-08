/**
 * NSE Seller Intelligence — domain model.
 * All timestamps are ISO strings. All dates are "YYYY-MM-DD" in Asia/Kolkata
 * trading-calendar terms unless suffixed with `Utc`.
 */

// ---------------------------------------------------------------------------
// Market data
// ---------------------------------------------------------------------------

export type OptionSide = "CE" | "PE";

export interface StrikeRow {
  strike: number;
  ce: SideQuote | null;
  pe: SideQuote | null;
}

export interface SideQuote {
  oi: number;
  changeInOi: number;
  volume: number;
  lastPrice: number;
  iv: number | null;
  /** Net change vs previous close, when the source provides it. */
  change: number | null;
}

export interface ExpiryChain {
  expiry: string; // YYYY-MM-DD
  rows: StrikeRow[];
  /** True when this expiry was the weekly contract on the trading date. */
  isWeekly: boolean;
}

export interface OptionChainSnapshot {
  symbol: "NIFTY";
  tradingDate: string; // YYYY-MM-DD
  spot: number;
  spotChange: number | null;
  chains: ExpiryChain[];
  /** Source that produced this snapshot. */
  source: DataSourceId;
  fetchedAt: string;
}

export interface DailyBar {
  date: string; // YYYY-MM-DD
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
}

export interface IndexDaily {
  symbol: "NIFTY";
  tradingDate: string;
  bar: DailyBar;
  prevBar: DailyBar | null;
  source: DataSourceId;
  fetchedAt: string;
}

// ---------------------------------------------------------------------------
// Data sources
// ---------------------------------------------------------------------------

export type DataSourceId = "nse" | "yahoo" | "stooq";

export type SourceStatus = "ok" | "degraded" | "blocked" | "timeout" | "error" | "untested";

export interface SourceHealth {
  id: DataSourceId;
  label: string;
  status: SourceStatus;
  detail: string;
  lastCheckedAt: string | null;
  latencyMs: number | null;
}

// ---------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------

export type SessionKind =
  | "trading"
  | "weekend"
  | "holiday"
  | "special"
  | "unverified";

export interface CalendarDayInfo {
  date: string;
  kind: SessionKind;
  /** Holiday / session description from the official circular. */
  description: string | null;
  /** True when the classification came from a verified live source. */
  verified: boolean;
  /** Modified trading hours, when announced (e.g. Muhurat session). */
  modifiedHours: string | null;
}

export interface CalendarYear {
  year: number;
  version: number;
  source: string;
  sourceUrl: string | null;
  publishedAt: string | null;
  retrievedAt: string;
  holidays: { date: string; description: string }[];
  specialSessions: { date: string; description: string; hours: string | null }[];
  /** True when this record is the bundled snapshot rather than a live fetch. */
  isBundledSnapshot: boolean;
}

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------

export type SignalKind =
  | "oi-wall"
  | "writing"
  | "unwinding"
  | "multi-expiry"
  | "rollover"
  | "pivot-agreement"
  | "volume-confirmation"
  | "concentration";

export interface EvidenceItem {
  kind: SignalKind;
  side: OptionSide;
  /** Human-readable explanation, e.g. "CE OI 41.2M at 24,500 (18% of total CE OI)". */
  detail: string;
  /** 0..1 weight this signal contributes to confidence. */
  weight: number;
}

export type LevelType = "support" | "resistance";

export interface PriceLevel {
  type: LevelType;
  /** Zone midpoint. */
  price: number;
  zoneLow: number;
  zoneHigh: number;
  strength: "strong" | "weak";
  confidence: number; // 0..100
  evidence: EvidenceItem[];
  /** Distances from spot at generation time, % */
  distancePct: number;
}

export interface BreakZone {
  type: "breakout" | "breakdown";
  above: number | null;
  below: number | null;
  trigger: string;
  confidence: number;
}

export interface StrikeAnalysis {
  strike: number;
  side: OptionSide;
  oi: number;
  oiSharePct: number;
  changeInOi: number;
  priceChangePct: number;
  activity: "writing" | "accumulation" | "unwinding" | "covering" | "quiet";
  volume: number;
}

export interface ExpiryAnalysis {
  expiry: string;
  isWeekly: boolean;
  totalCeOI: number;
  totalPeOI: number;
  pcrOi: number;
  hhiCe: number;
  hhiPe: number;
  strikes: StrikeAnalysis[];
}

export interface SessionAnalysis {
  id: string; // `${tradingDate}|${expiry}`
  tradingDate: string;
  expiry: string;
  modelVersion: string;
  generatedAt: string;
  simulated: boolean;
  spot: number;
  spotChangePct: number | null;
  nextSession: { date: string; verified: boolean } | null;
  expiries: ExpiryAnalysis[];
  levels: PriceLevel[];
  breakZones: BreakZone[];
  /** Overall data-quality notes that limit confidence. */
  limitations: string[];
  evidenceSummary: EvidenceItem[];
}

// ---------------------------------------------------------------------------
// Backtesting
// ---------------------------------------------------------------------------

export type LevelOutcome = "held" | "broke" | "no-touch" | "approached";

export interface LevelResult {
  analysisId: string;
  tradingDate: string;
  type: LevelType;
  price: number;
  confidence: number;
  outcome: LevelOutcome;
  /** Closest distance the next session came to the level, in points. */
  closestDistance: number | null;
  nextSessionDate: string;
}

export interface BacktestReport {
  id: string;
  generatedAt: string;
  sampleSize: number;
  /** Levels with an outcome, per type. */
  support: { n: number; heldPct: number; brokePct: number; noTouchPct: number; meanClosestDistance: number | null };
  resistance: { n: number; heldPct: number; brokePct: number; noTouchPct: number; meanClosestDistance: number | null };
  byConfidence: { bucket: string; n: number; heldPct: number }[];
  baseline: {
    /** Naive strategy: highest-OI PE strike = support, highest-OI CE strike = resistance. */
    supportHeldPct: number | null;
    resistanceHeldPct: number | null;
    n: number;
  };
  beatsBaseline: boolean | null;
  /** True when there is not enough data to claim validation either way. */
  insufficientData: boolean;
  notes: string[];
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

export type ReportFormat = "json" | "csv" | "text";

export interface StoredReport {
  /** SHA-256 of the payload — doubles as the dedupe key. */
  hash: string;
  name: string;
  source: DataSourceId;
  sourceUrl: string;
  tradingDate: string;
  expiry: string | null;
  format: ReportFormat;
  sizeBytes: number;
  downloadedAt: string;
  validationStatus: "valid" | "invalid" | "unvalidated";
  validationNotes: string;
  processingStatus: "processed" | "pending" | "failed";
  /** raw payload */
  payload: string;
}

export interface CacheRecord {
  key: string;
  category: "processed" | "analysis" | "prices" | "calendar";
  tradingDate: string | null;
  modelVersion: string;
  createdAt: string;
  payload: unknown;
}

export interface StorageStats {
  usageBytes: number;
  quotaBytes: number | null;
  persistent: boolean;
  reportCount: number;
  reportBytes: number;
  cachedDates: string[];
  analysisCount: number;
}
