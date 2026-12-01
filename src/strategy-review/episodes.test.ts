import { describe, expect, it } from "vitest";
import type { Trade } from "../domain/types";
import { reconstructDailyEpisodes } from "./episodes";
import { cbIntradayRankT0Plugin } from "./plugins/cbIntradayRankT0";

function trade(rowNumber: number, time: string, side: "buy" | "sell", quantity: number, price: number, fee = 0): Trade {
  const datetime = `2026-01-05 ${time}:00`;
  return { id: `row-${rowNumber}`, rowNumber, datetime, timestamp: new Date(datetime.replace(" ", "T")).getTime(), date: "2026-01-05", time: `${time}:00`, instrumentId: "123001.SZ.VA", side, quantity, price, fee, notional: quantity * price };
}

describe("reconstructDailyEpisodes", () => {
  it("reconstructs pyramid cost, T3 cash PnL, and same-day re-entry", () => {
    const episodes = reconstructDailyEpisodes([
      trade(2, "10:01", "buy", 100, 100, 1),
      trade(3, "10:11", "buy", 100, 102, 1),
      trade(4, "10:12", "sell", 200, 103, 2),
      trade(5, "10:21", "buy", 50, 104, 1),
      trade(6, "14:56", "sell", 50, 105, 1),
    ], cbIntradayRankT0Plugin);
    expect(episodes).toHaveLength(2);
    expect(episodes[0]).toMatchObject({ buyCount: 2, firstNode: "10:00", maxPosition: 200, grossPnl: 400, fees: 4, netPnl: 396, exitKind: "t3", pathKind: "pyramid-t3", complete: true });
    expect(episodes[1]).toMatchObject({ grossPnl: 50, fees: 2, netPnl: 48, exitKind: "eod", pathKind: "t3-reentry", reentryOf: episodes[0].id });
    expect(episodes[0].reentryNext).toBe(episodes[1].id);
  });

  it("keeps an unfinished path visible but unavailable for formal accounting", () => {
    const [episode] = reconstructDailyEpisodes([trade(2, "10:01", "buy", 100, 100)], cbIntradayRankT0Plugin);
    expect(episode).toMatchObject({ complete: false, pathKind: "incomplete", evidence: "Unavailable" });
  });
});
