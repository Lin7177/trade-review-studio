import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchActiveAccountTradeCsv, fetchDiagnosticOverview, fetchSingleT3Analysis, normalizeSingleT3Analysis, openReport, SingleT3AnalysisHttpError } from "./client";

afterEach(() => vi.unstubAllGlobals());

describe("fetchDiagnosticOverview", () => {
  it("passes the selected date range and accepts observed v1 evidence", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ schemaVersion: "1.0.0", evidence: "Observed", nodes: [], reduceDecisions: [], nodeEvents: 0, reduceEvaluations: null, persistedReduceActions: 0, reducePersistence: { mode: "cut_only", denominatorAvailable: false, keepReconstructionAvailable: false } }) });
    vi.stubGlobal("fetch", fetchMock);
    await fetchDiagnosticOverview("2024-01-02", "2024-01-03", { baseUrl: "http://local/" });
    expect(fetchMock.mock.calls[0][0]).toBe("http://local/api/v1/overview?start=2024-01-02&end=2024-01-03");
  });

  it("rejects incompatible evidence instead of silently downgrading", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ schemaVersion: "2.0.0", evidence: "Observed" }) }));
    await expect(fetchDiagnosticOverview("", "")).rejects.toThrow("不兼容");
  });

  it("opens a local report path and then reads its account trade CSV", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ schemaVersion: "1.0.0", reportPath: "D:\\reports\\case", reportName: "case", accountTradeFile: "account_trade.csv", accountTradeBytes: 12, diagnosticsAvailable: true, reviewMode: "complete", manifest: {} }) })
      .mockResolvedValueOnce({ ok: true, text: async () => "datetime,instrument_id\n" });
    vi.stubGlobal("fetch", fetchMock);
    const opened = await openReport("D:\\reports\\case", { baseUrl: "http://local/" });
    expect(opened.diagnosticsAvailable).toBe(true);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ reportPath: "D:\\reports\\case" });
    expect(await fetchActiveAccountTradeCsv({ baseUrl: "http://local/" })).toContain("datetime");
    expect(fetchMock.mock.calls[1][0]).toBe("http://local/api/v1/account-trade");
  });

  it("surfaces the report service error message", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 409, json: async () => ({ message: "缺少 account_trade.csv" }) }));
    await expect(openReport("D:\\bad")).rejects.toThrow("缺少 account_trade.csv");
  });

  it("requests single-T3 analysis with the selected date range", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        schemaVersion: "1.0.0",
        pathKind: "single-t3",
        evidence: "Reconciled",
        availability: "available",
        conclusion: { headline: "样本偏弱", detail: "描述性", tone: "negative" },
        coverage: { strictEpisodes: 2, eligibleEpisodes: 2, excludedEpisodes: 1, coverageRate: 2 / 3, tradingDays: 2, instruments: 2, marketMatched: 2, marketMissing: 0, marketStatus: "available", excludedByReason: [] },
        commonStats: { strictEpisodes: 2, excludedEpisodes: 1, tradingDays: 2, grossReturnMean: -0.01, netReturnMean: -0.02, winRate: 0, medianNetReturn: -0.02, p05NetReturn: -0.04 },
        marketOutcome: { anchorCount: 2, neutralBand: 0.001, marketStatus: "available", nextNode: { positive: 1, negative: 1, neutral: 0, missing: 0 }, eod: { positive: 1, negative: 1, neutral: 0, missing: 0 }, quadrants: [] },
        policyTermination: { cutCount: 2, reason: "risk", reasonCodes: [], causal: false, denominatorAvailable: false, denominatorNote: "CUT-only" },
        counterexamples: { negative: [], positive: [] },
        samples: [],
        warnings: [],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await fetchSingleT3Analysis("2026-01-02", "2026-01-03", { baseUrl: "http://local/" });
    expect(result.pathKind).toBe("single-t3");
    expect(result.commonStats.netReturnMean).toBe(-0.02);
    expect(fetchMock.mock.calls[0][0]).toBe("http://local/api/v1/path-analysis/single-t3?start=2026-01-02&end=2026-01-03");
  });

  it("preserves an unavailable market/report state without pretending it is a zero-result cohort", () => {
    const result = normalizeSingleT3Analysis({
      schemaVersion: "1.0.0",
      pathKind: "single-t3",
      evidence: "Unavailable",
      availability: "unavailable",
      unavailableReason: "未找到分钟行情 catalog",
      message: "不应覆盖 unavailableReason",
    });
    expect(result.availability).toBe("unavailable");
    if (result.availability === "unavailable") expect(result.unavailableReason).toBe("未找到分钟行情 catalog");
    expect(result.coverage.marketStatus).toBe("unavailable");
    expect(result.policyTermination.denominatorAvailable).toBe(false);
  });

  it("marks expected missing evidence HTTP responses as unavailable-capable errors", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 503, json: async () => ({ message: "catalog unavailable" }) }));
    const error = await fetchSingleT3Analysis("", "").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SingleT3AnalysisHttpError);
    expect((error as SingleT3AnalysisHttpError).unavailable).toBe(true);
  });
});
