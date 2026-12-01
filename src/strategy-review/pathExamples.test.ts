import { describe, expect, it } from "vitest";
import { selectPathExamples } from "./pathExamples";
import type { EpisodePathKind, PathCohort, StrategyEpisode } from "./types";

const kinds: EpisodePathKind[] = ["single-eod", "pyramid-eod", "single-t3", "pyramid-t3", "t3-reentry", "incomplete"];

function episode(pathKind: EpisodePathKind, index: number, complete = true): StrategyEpisode {
  return {
    id: `${pathKind}-${index}`,
    date: "2026-01-05",
    instrumentId: `bond-${index}`,
    startTime: "10:00:00",
    endTime: "14:55:00",
    firstNode: "10:00",
    exitKind: pathKind.includes("t3") ? "t3" : "eod",
    pathKind,
    buyCount: 1,
    maxPosition: 100,
    durationMinutes: 295,
    grossPnl: index,
    fees: 0,
    netPnl: index,
    complete,
    evidence: complete ? "Reconciled" : "Unavailable",
    fills: [],
    openingNotional: 10000,
  };
}

function cohort(pathKind: EpisodePathKind): PathCohort {
  return { pathKind, sampleSize: 1, grossPnl: 0, fees: 0, netPnl: 0, winRate: 0, evidence: pathKind === "incomplete" ? "Unavailable" : "Reconciled" };
}

describe("selectPathExamples", () => {
  it("keeps at least one concrete example for every visible path kind", () => {
    const episodes = kinds.map((kind, index) => episode(kind, index, kind !== "incomplete"));
    const selected = selectPathExamples(kinds.map(cohort), episodes, 2);

    expect(selected).toHaveLength(kinds.length);
    expect(new Set(selected.map((item) => item.pathKind))).toEqual(new Set(kinds));
  });

  it("fills the remaining default rows with distinct high-impact complete episodes", () => {
    const episodes = [episode("single-eod", 1), episode("single-t3", 2), ...Array.from({ length: 12 }, (_, index) => episode("single-eod", index + 10))];
    const selected = selectPathExamples([cohort("single-eod"), cohort("single-t3")], episodes);

    expect(selected).toHaveLength(10);
    expect(new Set(selected.map((item) => item.id)).size).toBe(10);
    expect(selected.some((item) => item.pathKind === "single-t3")).toBe(true);
  });
});
