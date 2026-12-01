import type {
  DiagnosticOverview,
  SingleT3Analysis,
  SingleT3AnalysisAvailable,
  SingleT3AnalysisUnavailable,
  SingleT3CommonStats,
  SingleT3Coverage,
  SingleT3Counterexample,
  SingleT3MarketAxisSummary,
  SingleT3MarketOutcome,
  SingleT3PolicyTermination,
  SingleT3QuadrantRow,
  SingleT3Sample,
} from "./types";
import type { EvidenceLevel } from "../types";

export const DEFAULT_EVIDENCE_URL = "http://127.0.0.1:43121";

export const SINGLE_T3_SCHEMA_VERSION = "1.0.0" as const;

export interface OpenReportResult {
  schemaVersion: "1.0.0";
  reportPath: string;
  reportName: string;
  accountTradeFile: string;
  accountTradeBytes: number;
  diagnosticsAvailable: boolean;
  reviewMode: "complete" | "csv_only";
  manifest: { caseId?: string; strategyId?: string } | null;
}

async function responseError(response: Response, fallback: string): Promise<Error> {
  try {
    const payload = await response.json() as { message?: string };
    return new Error(payload.message || fallback);
  } catch {
    return new Error(fallback);
  }
}

export class SingleT3AnalysisHttpError extends Error {
  readonly status: number;
  readonly unavailable: boolean;

  constructor(message: string, status: number) {
    super(message);
    this.name = "SingleT3AnalysisHttpError";
    this.status = status;
    // A missing catalog/report is an expected capability state, not a UI
    // crash.  Other status codes remain actionable request errors.
    this.unavailable = status === 404 || status === 409 || status === 422 || status === 503;
  }
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord {
  return value !== null && typeof value === "object" ? value as JsonRecord : {};
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asNullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function evidenceLevel(value: unknown, fallback: EvidenceLevel = "Unavailable"): EvidenceLevel {
  return value === "Observed" || value === "Reconciled" || value === "Assumed" || value === "Unavailable"
    ? value
    : fallback;
}

function normalizeAxis(value: unknown): SingleT3MarketAxisSummary {
  const row = asRecord(value);
  return {
    positive: asNumber(row.positive),
    negative: asNumber(row.negative),
    neutral: asNumber(row.neutral),
    missing: asNumber(row.missing),
  };
}

function normalizeCoverage(value: unknown): SingleT3Coverage {
  const row = asRecord(value);
  const strictEpisodes = asNumber(row.strictEpisodes, asNumber(row.sampleSize));
  const excludedEpisodes = asNumber(row.excludedEpisodes);
  const rawCoverageRate = asNullableNumber(row.coverageRate);
  const coverageRate = rawCoverageRate ?? (strictEpisodes + excludedEpisodes > 0
    ? strictEpisodes / (strictEpisodes + excludedEpisodes)
    : null);
  return {
    strictEpisodes,
    eligibleEpisodes: asNumber(row.eligibleEpisodes, strictEpisodes),
    excludedEpisodes,
    coverageRate,
    tradingDays: asNumber(row.tradingDays),
    instruments: asNumber(row.instruments),
    marketMatched: asNumber(row.marketMatched),
    marketMissing: asNumber(row.marketMissing),
    marketStatus: row.marketStatus === "available" || row.marketStatus === "partial" ? row.marketStatus : "unavailable",
    excludedByReason: asArray(row.excludedByReason).map((item) => {
      const exclusion = asRecord(item);
      return { reason: asString(exclusion.reason, "未分类"), count: asNumber(exclusion.count) };
    }),
  };
}

function normalizeCommonStats(value: unknown, coverage: SingleT3Coverage): SingleT3CommonStats {
  const row = asRecord(value);
  return {
    strictEpisodes: asNumber(row.strictEpisodes, coverage.strictEpisodes),
    excludedEpisodes: asNumber(row.excludedEpisodes, coverage.excludedEpisodes),
    tradingDays: asNumber(row.tradingDays, coverage.tradingDays),
    grossReturnMean: asNullableNumber(row.grossReturnMean),
    netReturnMean: asNullableNumber(row.netReturnMean),
    winRate: asNullableNumber(row.winRate),
    medianNetReturn: asNullableNumber(row.medianNetReturn),
    p05NetReturn: asNullableNumber(row.p05NetReturn),
    sampleSize: asNumber(row.sampleSize, coverage.strictEpisodes),
    instruments: asNumber(row.instruments, coverage.instruments),
    entryNotional: asNullableNumber(row.entryNotional),
    grossPnl: asNullableNumber(row.grossPnl),
    fees: asNullableNumber(row.fees),
    netPnl: asNullableNumber(row.netPnl),
    p25NetReturn: asNullableNumber(row.p25NetReturn),
    p75NetReturn: asNullableNumber(row.p75NetReturn),
    worstNetReturn: asNullableNumber(row.worstNetReturn),
  };
}

function normalizeQuadrants(value: unknown): SingleT3QuadrantRow[] {
  const row = asRecord(value);
  const source = Array.isArray(value) ? value : asArray(row.rows);
  return source.map((item) => {
    const quadrant = asRecord(item);
    return {
      key: asString(quadrant.key, "missing"),
      label: asString(quadrant.label, asString(quadrant.key, "不可用")),
      count: asNumber(quadrant.count),
      share: asNullableNumber(quadrant.share),
      meanNetReturn: asNullableNumber(quadrant.meanNetReturn),
    };
  });
}

function normalizeMarketOutcome(value: unknown, coverage: SingleT3Coverage): SingleT3MarketOutcome {
  const row = asRecord(value);
  const marketStatus = row.marketStatus === "available" || row.marketStatus === "partial" ? row.marketStatus : coverage.marketStatus;
  return {
    anchorCount: asNumber(row.anchorCount, coverage.marketMatched),
    neutralBand: asNullableNumber(row.neutralBand),
    marketStatus,
    nextNode: normalizeAxis(row.nextNode ?? row.next),
    eod: normalizeAxis(row.eod),
    quadrants: normalizeQuadrants(row.quadrants),
  };
}

function normalizePolicy(value: unknown): SingleT3PolicyTermination {
  const row = asRecord(value);
  return {
    name: asNullableString(row.name),
    version: asNullableString(row.version),
    paramsHash: asNullableString(row.paramsHash),
    cutCount: asNumber(row.cutCount),
    reason: asNullableString(row.reason),
    reasonCodes: asArray(row.reasonCodes).map((item) => {
      const reason = asRecord(item);
      return { reason: asString(reason.reason, "未分类"), count: asNumber(reason.count) };
    }),
    causal: false,
    denominatorAvailable: false,
    denominatorNote: asString(
      row.denominatorNote,
      "当前仅持久化 CUT 动作；KEEP / eligible 分母不可用，因此不能推断触发率或因果原因份额。",
    ),
  };
}

function normalizeSample(value: unknown): SingleT3Sample {
  const row = asRecord(value);
  return {
    episodeId: asString(row.episodeId, "—"),
    date: asString(row.date, "—"),
    instrumentId: asString(row.instrumentId, "—"),
    entryFillTime: asNullableString(row.entryFillTime),
    t3FillTime: asNullableString(row.t3FillTime),
    entryFillPrice: asNullableNumber(row.entryFillPrice),
    t3FillPrice: asNullableNumber(row.t3FillPrice),
    netReturn: asNullableNumber(row.netReturn),
    nextReturn: asNullableNumber(row.nextReturn),
    eodReturn: asNullableNumber(row.eodReturn),
    quadrant: asString(row.quadrant, "missing"),
    evidence: evidenceLevel(row.evidence),
    grossReturn: asNullableNumber(row.grossReturn),
    fees: asNullableNumber(row.fees),
    entryNotional: asNullableNumber(row.entryNotional),
    exclusionReason: asNullableString(row.exclusionReason),
  };
}

function normalizeCounterexample(value: unknown): SingleT3Counterexample {
  const row = asRecord(value);
  return {
    ...normalizeSample(row),
    explanation: asNullableString(row.explanation),
  };
}

/**
 * Normalize a response at the client boundary so a partial/unavailable
 * service response can still render an honest state instead of crashing the
 * workspace.  Required policy flags are forced to the endpoint's documented
 * CUT-only values rather than trusting a stale client payload.
 */
export function normalizeSingleT3Analysis(payload: unknown): SingleT3Analysis {
  const row = asRecord(payload);
  const availability = row.availability === "unavailable" || row.status === "unavailable" || row.available === false
    ? "unavailable"
    : "available";
  const coverage = normalizeCoverage(row.coverage);
  const commonStats = normalizeCommonStats(row.commonStats, coverage);
  const marketOutcome = normalizeMarketOutcome(row.marketOutcome, coverage);
  const conclusionRow = row.conclusion;
  const conclusion = typeof conclusionRow === "string"
    ? { headline: conclusionRow, detail: "", tone: "neutral" as const }
    : {
        headline: asString(asRecord(conclusionRow).headline, availability === "available" ? "单次建仓 → T3" : "单次建仓 → T3 暂不可用"),
        detail: asString(asRecord(conclusionRow).detail),
        tone: asRecord(conclusionRow).tone === "positive" || asRecord(conclusionRow).tone === "negative" || asRecord(conclusionRow).tone === "warning"
          ? asRecord(conclusionRow).tone
          : "neutral" as const,
      };
  const base = {
    schemaVersion: asString(row.schemaVersion, SINGLE_T3_SCHEMA_VERSION),
    pathKind: "single-t3" as const,
    evidence: evidenceLevel(row.evidence, availability === "available" ? "Reconciled" : "Unavailable"),
    availability,
    startDate: asNullableString(row.startDate),
    endDate: asNullableString(row.endDate),
    conclusion,
    coverage,
    commonStats,
    marketOutcome,
    policyTermination: normalizePolicy(row.policyTermination),
    counterexamples: {
      negative: asArray(asRecord(row.counterexamples).negative).map(normalizeCounterexample),
      positive: asArray(asRecord(row.counterexamples).positive).map(normalizeCounterexample),
    },
    samples: asArray(row.samples).map(normalizeSample),
    warnings: asArray(row.warnings).filter((item): item is string => typeof item === "string"),
  };
  if (availability === "unavailable") {
    return { ...base, availability, unavailableReason: asString(row.unavailableReason ?? row.message, "结构化路径证据暂不可用") } as SingleT3AnalysisUnavailable;
  }
  return { ...base, availability, unavailableReason: asNullableString(row.unavailableReason) } as SingleT3AnalysisAvailable;
}

export async function openReport(
  reportPath: string,
  options: { baseUrl?: string; signal?: AbortSignal } = {},
): Promise<OpenReportResult> {
  const baseUrl = (options.baseUrl ?? DEFAULT_EVIDENCE_URL).replace(/\/$/, "");
  const response = await fetch(`${baseUrl}/api/v1/open-report`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reportPath }),
    signal: options.signal,
  });
  if (!response.ok) throw await responseError(response, `报告识别服务返回 ${response.status}`);
  return await response.json() as OpenReportResult;
}

export async function fetchActiveAccountTradeCsv(
  options: { baseUrl?: string; signal?: AbortSignal } = {},
): Promise<string> {
  const baseUrl = (options.baseUrl ?? DEFAULT_EVIDENCE_URL).replace(/\/$/, "");
  const response = await fetch(`${baseUrl}/api/v1/account-trade`, { signal: options.signal });
  if (!response.ok) throw await responseError(response, `成交文件服务返回 ${response.status}`);
  return response.text();
}

export async function fetchDiagnosticOverview(
  start: string,
  end: string,
  options: { baseUrl?: string; signal?: AbortSignal } = {},
): Promise<DiagnosticOverview> {
  const baseUrl = (options.baseUrl ?? DEFAULT_EVIDENCE_URL).replace(/\/$/, "");
  const query = new URLSearchParams();
  if (start) query.set("start", start);
  if (end) query.set("end", end);
  const response = await fetch(`${baseUrl}/api/v1/overview?${query}`, { signal: options.signal });
  if (!response.ok) throw new Error(`诊断服务返回 ${response.status}`);
  const payload = await response.json() as DiagnosticOverview;
  if (payload.schemaVersion !== "1.0.0" || payload.evidence !== "Observed") {
    throw new Error(`不兼容的诊断证据版本：${payload.schemaVersion ?? "unknown"}`);
  }
  return payload;
}

export async function fetchSingleT3Analysis(
  start: string,
  end: string,
  options: { baseUrl?: string; signal?: AbortSignal } = {},
): Promise<SingleT3Analysis> {
  const baseUrl = (options.baseUrl ?? DEFAULT_EVIDENCE_URL).replace(/\/$/, "");
  const query = new URLSearchParams();
  if (start) query.set("start", start);
  if (end) query.set("end", end);
  const queryString = query.toString();
  const response = await fetch(`${baseUrl}/api/v1/path-analysis/single-t3${queryString ? `?${queryString}` : ""}`, {
    signal: options.signal,
  });
  if (!response.ok) {
    let message = `单次 T3 路径分析服务返回 ${response.status}`;
    try {
      const payload = await response.json() as JsonRecord;
      if (typeof payload.message === "string") message = payload.message;
      if (typeof payload.unavailableReason === "string") message = payload.unavailableReason;
    } catch {
      // Keep the status-based fallback when the service returned no JSON.
    }
    throw new SingleT3AnalysisHttpError(message, response.status);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("单次 T3 路径分析服务返回了无效 JSON");
  }
  const raw = asRecord(payload);
  const schemaVersion = asString(raw.schemaVersion);
  if (schemaVersion !== SINGLE_T3_SCHEMA_VERSION) {
    throw new Error(`不兼容的单次 T3 证据版本：${schemaVersion || "unknown"}`);
  }
  return normalizeSingleT3Analysis(payload);
}
