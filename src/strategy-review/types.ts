import type { Trade } from "../domain/types";

export type EvidenceLevel = "Observed" | "Reconciled" | "Assumed" | "Unavailable";
export type ReviewSeverity = "blocking" | "warning" | "info";
export type StrategyEventKind =
  | "node_buy"
  | "offcycle_sell"
  | "eod_sell"
  | "unexpected_buy"
  | "unexpected_sell"
  | "unknown";

export interface ScheduledNode {
  index: number;
  time: string;
  session: "morning" | "afternoon";
}

export interface ClassifiedTrade extends Trade {
  eventKind: StrategyEventKind;
  scheduledNode?: string;
  evidence: EvidenceLevel;
}

export interface StrategyReviewPlugin {
  id: string;
  name: string;
  description: string;
  scheduledNodes: ScheduledNode[];
  classifyTrade(trade: Trade): ClassifiedTrade;
}

/**
 * Optional evidence enrichers are deliberately separate from the CSV plugin.
 * A future structured strategy log can implement this contract and upgrade
 * Assumed/Unavailable events without changing the current review components.
 */
export interface StrategyEvidenceProvider<TPayload = unknown> {
  id: string;
  schemaVersion: string;
  supports(payload: unknown): payload is TPayload;
  enrich(base: StrategyReviewResult, payload: TPayload): StrategyReviewResult;
}

export interface QualityIssue {
  id: string;
  severity: ReviewSeverity;
  title: string;
  detail: string;
  count: number;
  evidence: EvidenceLevel;
}

export interface QualityReport {
  issues: QualityIssue[];
  blockingCount: number;
  exactDuplicateRows: number;
  fullTableMultiplier: number | null;
  timeRegressions: number;
  negativeInventoryEvents: number;
  nonFlatInstrumentDays: number;
  feeRates: number[];
}

export interface EpisodeFill extends ClassifiedTrade {
  positionAfter: number;
  averageCostAfter: number;
  realizedGrossPnl: number;
}

export type EpisodeExitKind = "t3" | "eod" | "unknown";
export type EpisodePathKind =
  | "single-eod"
  | "pyramid-eod"
  | "single-t3"
  | "pyramid-t3"
  | "t3-reentry"
  | "incomplete";

export interface StrategyEpisode {
  id: string;
  date: string;
  instrumentId: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  fills: EpisodeFill[];
  buyCount: number;
  firstNode?: string;
  maxPosition: number;
  openingNotional: number;
  grossPnl: number;
  fees: number;
  netPnl: number;
  exitKind: EpisodeExitKind;
  pathKind: EpisodePathKind;
  reentryOf?: string;
  reentryNext?: string;
  complete: boolean;
  evidence: EvidenceLevel;
}

export interface NodeDayCell {
  date: string;
  nodeTime: string;
  nodeIndex: number;
  buyCount: number;
  instrumentCount: number;
  buyNotional: number;
  evidence: EvidenceLevel;
  status: "fills_observed" | "no_fill_heartbeat_unknown";
}

export interface ReviewDailySummary {
  date: string;
  grossPnl: number;
  fees: number;
  netPnl: number;
  turnover: number;
  episodeCount: number;
  deepAddCount: number;
  t3ExitCount: number;
  eodExitCount: number;
  t3ReentryCount: number;
}

export interface PathCohort {
  pathKind: EpisodePathKind;
  sampleSize: number;
  grossPnl: number;
  fees: number;
  netPnl: number;
  winRate: number;
  evidence: EvidenceLevel;
}

export interface ReviewFinding {
  id: string;
  title: string;
  fact: string;
  impact: string;
  sampleSize: number;
  evidence: EvidenceLevel;
  limitation: string;
  experiment: string;
  tone: "warning" | "insight" | "neutral";
}

export interface StrategyReviewResult {
  pluginId: string;
  quality: QualityReport;
  events: ClassifiedTrade[];
  episodes: StrategyEpisode[];
  nodeCells: NodeDayCell[];
  daily: ReviewDailySummary[];
  cohorts: PathCohort[];
  findings: ReviewFinding[];
}
