import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseAccountTradeCsv } from "../data-adapters/accountTradeCsv";
import { analyzeStrategyTrades } from "./analyze";
import { cbIntradayRankT0Plugin } from "./plugins/cbIntradayRankT0";

describe("course synthetic sample", () => {
  it("reconciles all five complete paths and the intended afternoon node", () => {
    const csv = readFileSync(new URL("../../public/sample/cb_intraday_rank_t0.csv", import.meta.url), "utf8");
    const parsed = parseAccountTradeCsv(csv);
    const review = analyzeStrategyTrades(parsed.trades, cbIntradayRankT0Plugin);
    expect(parsed.trades).toHaveLength(14);
    expect(review.quality.blockingCount).toBe(0);
    expect(review.episodes).toHaveLength(6);
    expect(review.episodes.every((episode) => episode.complete)).toBe(true);
    expect(new Set(review.episodes.map((episode) => episode.pathKind))).toEqual(
      new Set(["single-eod", "pyramid-eod", "single-t3", "pyramid-t3", "t3-reentry"]),
    );
    expect(review.episodes.find((episode) => episode.instrumentId === "DEMO004.SZ.VA")?.firstNode).toBe("13:00");
    expect(review.episodes.reduce((total, episode) => total + episode.netPnl, 0)).toBeCloseTo(184, 8);
  });
});
