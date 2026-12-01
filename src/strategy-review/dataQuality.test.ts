import { describe, expect, it } from "vitest";
import type { Trade } from "../domain/types";
import { cbIntradayRankT0Plugin } from "./plugins/cbIntradayRankT0";
import { inspectTradeQuality } from "./dataQuality";

function trade(rowNumber: number, time: string, side: "buy" | "sell", quantity = 100, fee = 0): Trade {
  const datetime = `2026-01-05 ${time}:00`;
  return { id: `row-${rowNumber}`, rowNumber, datetime, timestamp: new Date(datetime.replace(" ", "T")).getTime(), date: "2026-01-05", time: `${time}:00`, instrumentId: "123001.SZ.VA", side, quantity, price: 100, fee, notional: quantity * 100 };
}

describe("inspectTradeQuality", () => {
  it("detects a full-table multiplication fingerprint without silently deduplicating", () => {
    const original = [trade(2, "10:01", "buy"), trade(3, "14:56", "sell")];
    const duplicated = [...original, { ...original[0], id: "copy-1", rowNumber: 4 }, { ...original[1], id: "copy-2", rowNumber: 5 }];
    const report = inspectTradeQuality(duplicated, cbIntradayRankT0Plugin);
    expect(report.fullTableMultiplier).toBe(2);
    expect(report.exactDuplicateRows).toBe(2);
    expect(report.blockingCount).toBe(1);
    expect(duplicated).toHaveLength(4);
  });

  it("detects time regressions, negative inventory, non-flat days, and fee segments", () => {
    const rows = [
      trade(2, "10:11", "sell", 100, 1),
      trade(3, "10:01", "buy", 50, 0),
    ];
    const report = inspectTradeQuality(rows, cbIntradayRankT0Plugin);
    expect(report.timeRegressions).toBe(1);
    expect(report.negativeInventoryEvents).toBe(1);
    expect(report.nonFlatInstrumentDays).toBe(1);
    expect(report.feeRates).toHaveLength(2);
  });
});
