import type { EvidenceLevel } from "../types";

export interface DiagnosticNodeSummary {
  nodeIndex: number;
  scheduledHm: string;
  status: string;
  failureStage: string;
  count: number;
}

export interface DiagnosticReduceSummary {
  decision: string;
  count: number;
  reduceQuantity: number;
}

export interface DeveloperDashboard {
  nodeFunnel: { heartbeats: number; universe: number; candidates: number; predictions: number; orderIntents: number };
  instrumentActions: Array<{ action: string; count: number }>;
  gateFailures: Array<{ gate: string; count: number }>;
  nodeDropReasons: Array<{ reason: string; count: number }>;
  cutTriggerConditions: Array<{ condition: string; count: number }>;
  cutAnalytics: {
    total: number; days: number; instruments: number; quantity: number; avgReturn: number | null;
    timeBuckets: Array<{ bucket: string; count: number }>;
    heldNodeBuckets: Array<{ bucket: string; count: number }>;
    lossBuckets: Array<{ bucket: string; count: number }>;
    rgBuckets: Array<{ bucket: string; count: number }>;
    reasonCodes: Array<{ reason: string; count: number }>;
    daily: Array<{ tradeDate: string; count: number; instruments: number; quantity: number }>;
    evidence: { complete: number; incomplete: number };
    policy?: { name?: string; version?: string; paramsHash?: string; params?: Record<string, unknown> };
  };
  orders: Array<{ state: string; sourceType: string; side: string; count: number; filledQuantity: number; fees: number }>;
  episodeEvents: Array<{ eventType: string; closeKind: string; count: number }>;
  lotKinds: Array<{ lotKind: string; count: number; quantity: number }>;
  cutDetails: Array<{ tradeDate: string; instrumentId: string; evaluationTs: string; realizedReturn: number; heldNodes: number; rgBreadth: number; reduceQuantity: number; conditionsJson: string }>;
  nodeMatrix: Array<{ tradeDate: string; nodeIndex: number; scheduledHm: string; status: string; failureStage: string; universeCount: number; candidateCount: number; predictionCount: number; orderIntentCount: number; stageDropsJson: string }>;
}

export interface DiagnosticOverview {
  schemaVersion: string;
  evidence: EvidenceLevel;
  startDate: string | null;
  endDate: string | null;
  nodeEvents: number;
  reduceEvaluations: null;
  persistedReduceActions: number;
  reducePersistence: { mode: "cut_only"; modeSource?: "manifest" | "events_inferred"; denominatorAvailable: false; keepReconstructionAvailable: boolean; catalogPath?: string | null };
  nodes: DiagnosticNodeSummary[];
  reduceDecisions: DiagnosticReduceSummary[];
  contractWarnings?: string[];
  developer?: DeveloperDashboard;
}

export type DiagnosticConnection =
  | { status: "connecting" }
  | { status: "unavailable"; message: string }
  | { status: "connected"; overview: DiagnosticOverview };

/**
 * The API contract for the first path-specific evidence slice.  The endpoint
 * deliberately keeps market outcomes separate from transaction facts: an
 * outcome is an after-the-fact label, never a decision reason.
 */
export type SingleT3AnalysisAvailability = "available" | "unavailable";
export type SingleT3AnalysisTone = "positive" | "negative" | "neutral" | "warning";
export type SingleT3MarketStatus = "available" | "partial" | "unavailable";

export interface SingleT3Conclusion {
  headline: string;
  detail: string;
  tone: SingleT3AnalysisTone;
}

export interface SingleT3Exclusion {
  reason: string;
  count: number;
}

export interface SingleT3Coverage {
  strictEpisodes: number;
  eligibleEpisodes: number;
  excludedEpisodes: number;
  coverageRate: number | null;
  tradingDays: number;
  instruments: number;
  marketMatched: number;
  marketMissing: number;
  marketStatus: SingleT3MarketStatus;
  excludedByReason: SingleT3Exclusion[];
}

/**
 * Return figures are normalized by actual entry fills, not signal prices.
 * Nullable values are intentional when a fill or a fee cannot be reconciled.
 */
export interface SingleT3CommonStats {
  strictEpisodes: number;
  excludedEpisodes: number;
  tradingDays: number;
  grossReturnMean: number | null;
  netReturnMean: number | null;
  winRate: number | null;
  medianNetReturn: number | null;
  p05NetReturn: number | null;
  sampleSize?: number;
  instruments?: number;
  entryNotional?: number | null;
  grossPnl?: number | null;
  fees?: number | null;
  netPnl?: number | null;
  p25NetReturn?: number | null;
  p75NetReturn?: number | null;
  worstNetReturn?: number | null;
}

export interface SingleT3MarketAxisSummary {
  positive: number;
  negative: number;
  neutral: number;
  missing: number;
}

export type SingleT3QuadrantKey =
  | "next_up_eod_up"
  | "next_up_eod_down"
  | "next_down_eod_up"
  | "next_down_eod_down"
  | "neutral"
  | "missing";

export interface SingleT3QuadrantRow {
  key: SingleT3QuadrantKey | string;
  label: string;
  count: number;
  share: number | null;
  meanNetReturn: number | null;
}

export interface SingleT3MarketOutcome {
  anchorCount: number;
  neutralBand: number | null;
  marketStatus: SingleT3MarketStatus;
  nextNode: SingleT3MarketAxisSummary;
  eod: SingleT3MarketAxisSummary;
  quadrants: SingleT3QuadrantRow[];
}

export interface SingleT3PolicyTermination {
  name?: string | null;
  version?: string | null;
  paramsHash?: string | null;
  cutCount: number;
  reason: string | null;
  reasonCodes: Array<{ reason: string; count: number }>;
  /** Always false for this endpoint: CUT-only logs cannot establish causality. */
  causal: false;
  /** Always false until KEEP/eligible actions are persisted. */
  denominatorAvailable: false;
  denominatorNote: string;
}

export interface SingleT3Sample {
  episodeId: string;
  date: string;
  instrumentId: string;
  entryFillTime: string | null;
  t3FillTime: string | null;
  entryFillPrice: number | null;
  t3FillPrice: number | null;
  netReturn: number | null;
  nextReturn: number | null;
  eodReturn: number | null;
  quadrant: SingleT3QuadrantKey | string;
  evidence: EvidenceLevel;
  /** Optional detail used by the counterexample cards and episode drawer. */
  grossReturn?: number | null;
  fees?: number | null;
  entryNotional?: number | null;
  exclusionReason?: string | null;
}

export type SingleT3Counterexample = SingleT3Sample & {
  explanation?: string | null;
};

export interface SingleT3AnalysisBase {
  schemaVersion: string;
  pathKind: "single-t3";
  evidence: EvidenceLevel;
  availability: SingleT3AnalysisAvailability;
  startDate: string | null;
  endDate: string | null;
  conclusion: SingleT3Conclusion;
  coverage: SingleT3Coverage;
  commonStats: SingleT3CommonStats;
  marketOutcome: SingleT3MarketOutcome;
  policyTermination: SingleT3PolicyTermination;
  counterexamples: {
    negative: SingleT3Counterexample[];
    positive: SingleT3Counterexample[];
  };
  samples: SingleT3Sample[];
  warnings: string[];
}

export interface SingleT3AnalysisUnavailable extends SingleT3AnalysisBase {
  availability: "unavailable";
  unavailableReason: string;
}

export interface SingleT3AnalysisAvailable extends SingleT3AnalysisBase {
  availability: "available";
  unavailableReason?: string | null;
}

export type SingleT3Analysis = SingleT3AnalysisAvailable | SingleT3AnalysisUnavailable;
