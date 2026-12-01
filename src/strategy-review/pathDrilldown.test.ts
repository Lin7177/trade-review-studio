import { describe, expect, it } from "vitest";
import type { EpisodePathKind, StrategyEpisode } from "./types";
import { pathEpisodePage } from "./pathDrilldown";

function episode(pathKind: EpisodePathKind, index: number, date: string, netPnl: number): StrategyEpisode {
  return {
    id: `${pathKind}-${index}`,
    date,
    instrumentId: `bond-${index}`,
    startTime: "10:01:00",
    endTime: "10:11:00",
    openingNotional: 10000,
    fills: [],
    buyCount: 1,
    firstNode: "10:00",
    maxPosition: 100,
    exitKind: pathKind.includes("t3") ? "t3" : "eod",
    pathKind,
    durationMinutes: 10,
    grossPnl: netPnl,
    fees: 0,
    netPnl,
    complete: true,
    evidence: "Reconciled",
  };
}

describe("pathEpisodePage", () => {
  it("filters one cohort and orders recent dates before pnl impact", () => {
    const page = pathEpisodePage([
      episode("single-eod", 1, "2024-01-02", 20),
      episode("single-t3", 2, "2024-01-03", 999),
      episode("single-eod", 3, "2024-01-03", -50),
      episode("single-eod", 4, "2024-01-03", 10),
    ], "single-eod", 1, 10);
    expect(page.items.map((item) => item.id)).toEqual(["single-eod-3", "single-eod-4", "single-eod-1"]);
    expect(page.total).toBe(3);
  });

  it("paginates every sample and clamps an out-of-range page", () => {
    const episodes = Array.from({ length: 121 }, (_, index) => episode("pyramid-eod", index, "2024-01-02", index));
    const page = pathEpisodePage(episodes, "pyramid-eod", 99, 50);
    expect(page.page).toBe(3);
    expect(page.pageCount).toBe(3);
    expect(page.start).toBe(101);
    expect(page.end).toBe(121);
    expect(page.items).toHaveLength(21);
  });
});
