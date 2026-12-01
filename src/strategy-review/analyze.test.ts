import { describe, expect, it } from "vitest";
import type { Trade } from "../domain/types";
import { analyzeStrategyTrades } from "./analyze";
import { cbIntradayRankT0Plugin } from "./plugins/cbIntradayRankT0";

function trade(rowNumber: number, date: string, time: string, side: "buy" | "sell", quantity: number, price: number, fee = 0): Trade {
  const datetime = `${date} ${time}:00`;
  return { id: `row-${rowNumber}`, rowNumber, datetime, timestamp: new Date(datetime.replace(" ", "T")).getTime(), date, time: `${time}:00`, instrumentId: "123001.SZ.VA", side, quantity, price, fee, notional: quantity * price };
}

describe("analyzeStrategyTrades", () => {
  it("builds all node cells and leaves empty nodes epistemically unavailable", () => {
    const review = analyzeStrategyTrades([
      trade(2, "2026-01-05", "10:01", "buy", 100, 100),
      trade(3, "2026-01-05", "14:56", "sell", 100, 101),
      trade(4, "2026-01-06", "10:01", "buy", 100, 100),
      trade(5, "2026-01-06", "14:56", "sell", 100, 99),
    ], cbIntradayRankT0Plugin);
    expect(review.nodeCells).toHaveLength(36);
    expect(review.nodeCells.find((cell) => cell.date === "2026-01-05" && cell.nodeTime === "10:00")).toMatchObject({ buyCount: 1, status: "fills_observed", evidence: "Observed" });
    expect(review.nodeCells.find((cell) => cell.nodeTime === "13:00")).toMatchObject({ buyCount: 0, status: "no_fill_heartbeat_unknown", evidence: "Unavailable" });
    expect(review.findings.find((finding) => finding.id === "node-gap-13:00")?.limitation).toContain("heartbeat");
  });

  it("summarizes path cohorts and evidence-aware experiment hypotheses", () => {
    const review = analyzeStrategyTrades([
      trade(2, "2026-01-05", "10:01", "buy", 100, 100, 1),
      trade(3, "2026-01-05", "10:11", "buy", 100, 101, 1),
      trade(4, "2026-01-05", "10:21", "buy", 100, 102, 1),
      trade(5, "2026-01-05", "10:31", "buy", 100, 103, 1),
      trade(6, "2026-01-05", "10:32", "sell", 400, 99, 4),
      trade(7, "2026-01-05", "10:41", "buy", 50, 100, 1),
      trade(8, "2026-01-05", "14:56", "sell", 50, 101, 1),
    ], cbIntradayRankT0Plugin);
    expect(review.daily[0]).toMatchObject({ episodeCount: 2, deepAddCount: 1, t3ExitCount: 1, eodExitCount: 1, t3ReentryCount: 1, fees: 10 });
    expect(review.cohorts.find((cohort) => cohort.pathKind === "pyramid-t3")?.sampleSize).toBe(1);
    expect(review.findings.find((finding) => finding.id === "deep-add-paths")).toMatchObject({ sampleSize: 1, evidence: "Reconciled" });
    expect(review.findings.find((finding) => finding.id === "t3-same-day-reentry")?.experiment).toContain("冷却");
    expect(review.findings.find((finding) => finding.id === "explicit-fee-accounting")?.limitation).toContain("点差");
  });
});
