import { describe, expect, it } from "vitest";
import type { Trade } from "../../domain/types";
import { analyzeStrategyTrades } from "../analyze";
import { getStrategyReviewPlugin, listStrategyReviewPlugins } from "../registry";
import { exampleMinimalPlugin } from "./exampleMinimal";

function trade(
  rowNumber: number,
  time: string,
  side: "buy" | "sell",
  quantity: number,
  price: number,
  fee = 0,
): Trade {
  const datetime = `2026-01-05 ${time}:00`;
  return {
    id: `example-${rowNumber}`,
    rowNumber,
    datetime,
    timestamp: new Date(datetime.replace(" ", "T")).getTime(),
    date: "2026-01-05",
    time: `${time}:00`,
    instrumentId: "EXAMPLE.SZ.VA",
    side,
    quantity,
    price,
    fee,
    notional: quantity * price,
  };
}

describe("example minimal strategy plugin", () => {
  it("is discoverable through the registry and follows the event contract", () => {
    expect(listStrategyReviewPlugins().map((plugin) => plugin.id)).toContain("example_minimal");
    expect(getStrategyReviewPlugin("example_minimal")).toBe(exampleMinimalPlugin);
    expect(new Set(listStrategyReviewPlugins().map((plugin) => plugin.id)).size).toBe(listStrategyReviewPlugins().length);

    expect(exampleMinimalPlugin.classifyTrade(trade(1, "10:01", "buy", 100, 100))).toMatchObject({
      eventKind: "node_buy",
      scheduledNode: "10:00",
      evidence: "Assumed",
    });
    expect(exampleMinimalPlugin.classifyTrade(trade(2, "10:12", "sell", 100, 99))).toMatchObject({
      eventKind: "offcycle_sell",
      evidence: "Assumed",
    });
    expect(exampleMinimalPlugin.classifyTrade(trade(3, "14:56", "sell", 100, 99))).toMatchObject({
      eventKind: "eod_sell",
      evidence: "Assumed",
    });
    expect(exampleMinimalPlugin.classifyTrade(trade(4, "10:05", "buy", 100, 100))).toMatchObject({
      eventKind: "unexpected_buy",
      evidence: "Observed",
    });
  });

  it("counts fills as one pyramid Episode, keeps fees explicit, and links T3 re-entry", () => {
    const review = analyzeStrategyTrades([
      trade(1, "10:01", "buy", 100, 100, 1),
      trade(2, "10:11", "buy", 100, 102, 1),
      trade(3, "10:12", "sell", 200, 103, 2),
      trade(4, "14:01", "buy", 50, 104, 1),
      trade(5, "14:56", "sell", 50, 105, 1),
    ], exampleMinimalPlugin);

    expect(review.quality.blockingCount).toBe(0);
    expect(review.episodes).toHaveLength(2);
    expect(review.episodes[0]).toMatchObject({
      buyCount: 2,
      firstNode: "10:00",
      grossPnl: 400,
      fees: 4,
      netPnl: 396,
      exitKind: "t3",
      pathKind: "pyramid-t3",
      complete: true,
    });
    expect(review.episodes[1]).toMatchObject({
      grossPnl: 50,
      fees: 2,
      netPnl: 48,
      exitKind: "eod",
      pathKind: "t3-reentry",
      reentryOf: review.episodes[0].id,
      complete: true,
    });
    expect(review.daily[0]).toMatchObject({
      episodeCount: 2,
      fees: 6,
      netPnl: 444,
      t3ExitCount: 1,
      eodExitCount: 1,
      t3ReentryCount: 1,
    });
  });

  it("blocks negative inventory instead of treating an unsupported reversal as a valid review", () => {
    const review = analyzeStrategyTrades([
      trade(1, "10:01", "buy", 100, 100),
      trade(2, "10:12", "sell", 150, 110, 15),
    ], exampleMinimalPlugin);

    expect(review.quality).toMatchObject({ blockingCount: 1, negativeInventoryEvents: 1 });
    expect(review.episodes[0]).toMatchObject({ complete: false, pathKind: "incomplete", evidence: "Unavailable" });
  });
});
