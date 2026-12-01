import { describe, expect, it } from "vitest";
import { reconstructRoundTrips } from "./roundTrips";
import type { Trade } from "../domain/types";

function trade(
  rowNumber: number,
  side: "buy" | "sell",
  quantity: number,
  price: number,
  fee = 0,
  datetime = `2026-01-05 10:${String(rowNumber).padStart(2, "0")}:00`,
): Trade {
  return {
    id: `row-${rowNumber}`,
    rowNumber,
    datetime,
    timestamp: new Date(datetime.replace(" ", "T")).getTime(),
    date: datetime.slice(0, 10),
    time: datetime.slice(11),
    instrumentId: "123001.SZ.VA",
    side,
    quantity,
    price,
    fee,
    notional: quantity * price,
  };
}

describe("reconstructRoundTrips", () => {
  it("calculates a complete long cycle from cash flows", () => {
    const result = reconstructRoundTrips([
      trade(1, "buy", 100, 120, 2),
      trade(2, "sell", 100, 122, 2),
    ]);
    expect(result.cycles).toHaveLength(1);
    expect(result.cycles[0]).toMatchObject({
      direction: "long",
      openingNotional: 12000,
      grossPnl: 200,
      fees: 4,
      netPnl: 196,
      maxAbsPosition: 100,
    });
  });

  it("calculates a complete short cycle", () => {
    const result = reconstructRoundTrips([
      trade(1, "sell", 50, 130, 1),
      trade(2, "buy", 50, 126, 1),
    ]);
    expect(result.cycles[0].direction).toBe("short");
    expect(result.cycles[0].netPnl).toBe(198);
  });

  it("splits a reversal across two cycles and allocates fees", () => {
    const result = reconstructRoundTrips([
      trade(1, "buy", 100, 100),
      trade(2, "sell", 150, 110, 15),
      trade(3, "buy", 50, 105, 5),
    ]);
    expect(result.cycles).toHaveLength(2);
    expect(result.cycles[0].direction).toBe("long");
    expect(result.cycles[0].fees).toBeCloseTo(10);
    expect(result.cycles[0].netPnl).toBeCloseTo(990);
    expect(result.cycles[1].direction).toBe("short");
    expect(result.cycles[1].fees).toBeCloseTo(10);
    expect(result.cycles[1].netPnl).toBeCloseTo(240);
  });

  it("excludes unfinished positions from completed cycles", () => {
    const result = reconstructRoundTrips([trade(1, "buy", 100, 120, 2)]);
    expect(result.cycles).toHaveLength(0);
    expect(result.incomplete).toHaveLength(1);
    expect(result.incomplete[0].position).toBe(100);
  });
});
