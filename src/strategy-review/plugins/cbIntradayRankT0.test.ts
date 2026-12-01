import { describe, expect, it } from "vitest";
import type { Trade } from "../../domain/types";
import { CB_INTRADAY_RANK_T0_NODES, cbIntradayRankT0Plugin } from "./cbIntradayRankT0";

function trade(time: string, side: "buy" | "sell"): Trade {
  const datetime = `2026-01-05 ${time}:00`;
  return {
    id: `${side}-${time}`,
    rowNumber: 2,
    datetime,
    timestamp: new Date(datetime.replace(" ", "T")).getTime(),
    date: "2026-01-05",
    time: `${time}:00`,
    instrumentId: "123001.SZ.VA",
    side,
    quantity: 100,
    price: 120,
    fee: 1.2,
    notional: 12000,
  };
}

describe("cb_intraday_rank_t0 plugin", () => {
  it("defines exactly the agreed 18 nodes", () => {
    expect(CB_INTRADAY_RANK_T0_NODES.map((node) => node.time)).toEqual([
      "10:00", "10:10", "10:20", "10:30", "10:40", "10:50", "11:00", "11:10", "11:20",
      "13:00", "13:10", "13:20", "13:30", "13:40", "13:50", "14:00", "14:10", "14:20",
    ]);
  });

  it.each([
    ["10:01", "10:00"],
    ["11:21", "11:20"],
    ["13:01", "13:00"],
    ["13:11", "13:10"],
    ["14:21", "14:20"],
  ])("maps next-minute BUY %s to scheduled node %s", (fillTime, nodeTime) => {
    expect(cbIntradayRankT0Plugin.classifyTrade(trade(fillTime, "buy"))).toMatchObject({
      eventKind: "node_buy",
      scheduledNode: nodeTime,
      evidence: "Assumed",
    });
  });

  it("separates off-cycle, EOD, and unexpected sells", () => {
    expect(cbIntradayRankT0Plugin.classifyTrade(trade("10:12", "sell")).eventKind).toBe("offcycle_sell");
    expect(cbIntradayRankT0Plugin.classifyTrade(trade("14:56", "sell")).eventKind).toBe("eod_sell");
    expect(cbIntradayRankT0Plugin.classifyTrade(trade("10:11", "sell")).eventKind).toBe("unexpected_sell");
  });

  it("does not pretend a non-node buy has a strategy reason", () => {
    expect(cbIntradayRankT0Plugin.classifyTrade(trade("10:05", "buy"))).toMatchObject({
      eventKind: "unexpected_buy",
      evidence: "Observed",
    });
  });
});
