import type { Trade } from "../domain/types";
import type { EpisodeFill, EpisodePathKind, StrategyEpisode, StrategyReviewPlugin } from "./types";

const EPSILON = 1e-9;

function pathKind(buyCount: number, exitKind: StrategyEpisode["exitKind"], reentryOf?: string): EpisodePathKind {
  if (reentryOf) return "t3-reentry";
  if (exitKind === "eod") return buyCount > 1 ? "pyramid-eod" : "single-eod";
  if (exitKind === "t3") return buyCount > 1 ? "pyramid-t3" : "single-t3";
  return "incomplete";
}

export function reconstructDailyEpisodes(trades: Trade[], plugin: StrategyReviewPlugin): StrategyEpisode[] {
  const groups = new Map<string, Trade[]>();
  trades.forEach((trade) => {
    const key = `${trade.date}|${trade.instrumentId}`;
    groups.set(key, [...(groups.get(key) ?? []), trade]);
  });

  const episodes: StrategyEpisode[] = [];
  groups.forEach((group, key) => {
    const [date, instrumentId] = key.split("|");
    const ordered = group.sort((a, b) => a.timestamp - b.timestamp || a.rowNumber - b.rowNumber);
    let position = 0;
    let averageCost = 0;
    let active: EpisodeFill[] = [];
    let openingNotional = 0;
    let grossPnl = 0;
    let maxPosition = 0;
    let previousEpisodeId: string | undefined;
    let previousExitKind: StrategyEpisode["exitKind"] | undefined;

    const finish = (complete: boolean) => {
      if (!active.length) return;
      const first = active[0];
      const last = active.at(-1)!;
      const buyCount = active.filter((fill) => fill.side === "buy").length;
      const exitKind = complete
        ? last.eventKind === "eod_sell" ? "eod" : last.eventKind === "offcycle_sell" ? "t3" : "unknown"
        : "unknown";
      const id = `${date}-${instrumentId}-ep-${episodes.filter((episode) => episode.date === date && episode.instrumentId === instrumentId).length + 1}`;
      const reentryOf = previousExitKind === "t3" ? previousEpisodeId : undefined;
      const episode: StrategyEpisode = {
        id,
        date,
        instrumentId,
        startTime: first.datetime,
        endTime: last.datetime,
        durationMinutes: Math.max(0, (last.timestamp - first.timestamp) / 60000),
        fills: active,
        buyCount,
        firstNode: active.find((fill) => fill.eventKind === "node_buy")?.scheduledNode,
        maxPosition,
        openingNotional,
        grossPnl,
        fees: active.reduce((sum, fill) => sum + fill.fee, 0),
        netPnl: grossPnl - active.reduce((sum, fill) => sum + fill.fee, 0),
        exitKind,
        pathKind: pathKind(buyCount, exitKind, reentryOf),
        reentryOf,
        complete,
        evidence: complete ? "Reconciled" : "Unavailable",
      };
      const previous = previousEpisodeId ? episodes.find((candidate) => candidate.id === previousEpisodeId) : undefined;
      if (previous && reentryOf) previous.reentryNext = id;
      episodes.push(episode);
      previousEpisodeId = id;
      previousExitKind = exitKind;
      active = [];
      openingNotional = 0;
      grossPnl = 0;
      maxPosition = 0;
    };

    ordered.forEach((trade) => {
      const classified = plugin.classifyTrade(trade);
      let realizedGrossPnl = 0;
      if (trade.side === "buy") {
        const nextPosition = position + trade.quantity;
        averageCost = nextPosition > EPSILON
          ? (averageCost * position + trade.price * trade.quantity) / nextPosition
          : 0;
        position = nextPosition;
        openingNotional += trade.notional;
      } else {
        const closingQuantity = Math.min(position, trade.quantity);
        realizedGrossPnl = (trade.price - averageCost) * closingQuantity;
        grossPnl += realizedGrossPnl;
        position -= trade.quantity;
        if (Math.abs(position) < EPSILON) {
          position = 0;
          averageCost = 0;
        }
      }
      maxPosition = Math.max(maxPosition, position);
      active.push({ ...classified, positionAfter: position, averageCostAfter: averageCost, realizedGrossPnl });
      if (position === 0) finish(true);
    });
    if (active.length) finish(false);
  });

  return episodes.sort((a, b) => a.startTime.localeCompare(b.startTime) || a.id.localeCompare(b.id));
}
