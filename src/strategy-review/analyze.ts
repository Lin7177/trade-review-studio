import type { Trade } from "../domain/types";
import { inspectTradeQuality } from "./dataQuality";
import { reconstructDailyEpisodes } from "./episodes";
import type { EpisodePathKind, NodeDayCell, PathCohort, ReviewDailySummary, ReviewFinding, StrategyReviewPlugin, StrategyReviewResult } from "./types";

function sum<T>(items: T[], value: (item: T) => number) {
  return items.reduce((total, item) => total + value(item), 0);
}

export function analyzeStrategyTrades(trades: Trade[], plugin: StrategyReviewPlugin): StrategyReviewResult {
  const events = trades.map((trade) => plugin.classifyTrade(trade));
  const quality = inspectTradeQuality(trades, plugin);
  const episodes = reconstructDailyEpisodes(trades, plugin);
  const dates = [...new Set(trades.map((trade) => trade.date))].sort();
  const nodeFillIndex = new Map<string, typeof events>();
  const tradesByDate = new Map<string, Trade[]>();
  const episodesByDate = new Map<string, typeof episodes>();
  events.forEach((event) => {
    if (event.eventKind !== "node_buy" || !event.scheduledNode) return;
    const key = `${event.date}|${event.scheduledNode}`;
    nodeFillIndex.set(key, [...(nodeFillIndex.get(key) ?? []), event]);
  });
  trades.forEach((trade) => tradesByDate.set(trade.date, [...(tradesByDate.get(trade.date) ?? []), trade]));
  episodes.forEach((episode) => episodesByDate.set(episode.date, [...(episodesByDate.get(episode.date) ?? []), episode]));

  const nodeCells: NodeDayCell[] = dates.flatMap((date) =>
    plugin.scheduledNodes.map((node) => {
      const fills = nodeFillIndex.get(`${date}|${node.time}`) ?? [];
      return {
        date,
        nodeTime: node.time,
        nodeIndex: node.index,
        buyCount: fills.length,
        instrumentCount: new Set(fills.map((fill) => fill.instrumentId)).size,
        buyNotional: sum(fills, (fill) => fill.notional),
        evidence: fills.length ? "Observed" as const : "Unavailable" as const,
        status: fills.length ? "fills_observed" as const : "no_fill_heartbeat_unknown" as const,
      };
    }),
  );

  const daily: ReviewDailySummary[] = dates.map((date) => {
    const dayEpisodes = (episodesByDate.get(date) ?? []).filter((episode) => episode.complete);
    const dayTrades = tradesByDate.get(date) ?? [];
    return {
      date,
      grossPnl: sum(dayEpisodes, (episode) => episode.grossPnl),
      fees: sum(dayEpisodes, (episode) => episode.fees),
      netPnl: sum(dayEpisodes, (episode) => episode.netPnl),
      turnover: sum(dayTrades, (trade) => trade.notional),
      episodeCount: dayEpisodes.length,
      deepAddCount: dayEpisodes.filter((episode) => episode.buyCount >= 4).length,
      t3ExitCount: dayEpisodes.filter((episode) => episode.exitKind === "t3").length,
      eodExitCount: dayEpisodes.filter((episode) => episode.exitKind === "eod").length,
      t3ReentryCount: dayEpisodes.filter((episode) => Boolean(episode.reentryOf)).length,
    };
  });

  const pathKinds: EpisodePathKind[] = ["single-eod", "pyramid-eod", "single-t3", "pyramid-t3", "t3-reentry", "incomplete"];
  const cohorts: PathCohort[] = pathKinds.map((pathKind) => {
    const members = episodes.filter((episode) => episode.pathKind === pathKind);
    const complete = members.filter((episode) => episode.complete);
    return {
      pathKind,
      sampleSize: members.length,
      grossPnl: sum(complete, (episode) => episode.grossPnl),
      fees: sum(complete, (episode) => episode.fees),
      netPnl: sum(complete, (episode) => episode.netPnl),
      winRate: complete.length ? complete.filter((episode) => episode.netPnl > 0).length / complete.length : 0,
      evidence: pathKind === "incomplete" ? "Unavailable" : "Reconciled",
    };
  });

  const findings: ReviewFinding[] = [];
  plugin.scheduledNodes.forEach((node) => {
    const cells = nodeCells.filter((cell) => cell.nodeTime === node.time);
    if (cells.length && cells.every((cell) => cell.buyCount === 0)) {
      findings.push({
        id: `node-gap-${node.time}`,
        title: `${node.time} 长期无成交证据`,
        fact: `${cells.length} 个有交易记录的日期中，该计划节点没有出现BUY fill。`,
        impact: "无法区分节点未运行、特征/模型为空、gate阻挡或主动无交易。",
        sampleSize: cells.length,
        evidence: "Unavailable",
        limitation: "account_trade.csv只有成交，没有节点heartbeat或未下单原因。",
        experiment: "下一代日志为每个计划节点写入heartbeat和failure_stage。",
        tone: "warning",
      });
    }
  });

  const deepAdds = episodes.filter((episode) => episode.complete && episode.buyCount >= 4);
  if (deepAdds.length) {
    findings.push({
      id: "deep-add-paths",
      title: "深度金字塔路径值得单独验证",
      fact: `${deepAdds.length} 个完整Episode包含至少4次买入，合计净成交现金盈亏 ${sum(deepAdds, (episode) => episode.netPnl).toFixed(2)}。`,
      impact: "深度加仓可能集中显式费用和尾部损失，也可能只是持续有效信号的结果。",
      sampleSize: deepAdds.length,
      evidence: "Reconciled",
      limitation: "路径分层是相关性，不证明第4次买入造成后续结果。",
      experiment: "对照测试max_add或persistence gate，并在时间外样本复验。",
      tone: "insight",
    });
  }

  const reentries = episodes.filter((episode) => Boolean(episode.reentryOf));
  if (reentries.length) {
    findings.push({
      id: "t3-same-day-reentry",
      title: "存在T3退出后同日重新买入",
      fact: `${reentries.length} 个Episode紧随同券当日T3退出之后重新建仓。`,
      impact: "这些路径会形成额外的显式成交和费用，应作为冷却机制实验候选。",
      sampleSize: reentries.length,
      evidence: "Reconciled",
      limitation: "重新买入可能来自新的有效信号，CSV无法判断前次退出是否错误。",
      experiment: "比较无冷却、冷却至下一节点和当日不再入场三种实验臂。",
      tone: "insight",
    });
  }

  const totalFees = sum(daily, (row) => row.fees);
  const totalGross = sum(daily, (row) => row.grossPnl);
  if (totalFees > 0) {
    findings.push({
      id: "explicit-fee-accounting",
      title: "显式佣金需要独立核算",
      fact: `完整Episode毛盈亏 ${totalGross.toFixed(2)}，显式佣金 ${totalFees.toFixed(2)}。`,
      impact: "有费版本可以定位费用集中在哪些真实成交路径。",
      sampleSize: episodes.filter((episode) => episode.complete).length,
      evidence: "Reconciled",
      limitation: "这不是无费策略反事实，也不包含点差和滑点。",
      experiment: "使用同策略同配置的有费/无费独立回测比较，而非从CSV机械扣除费用。",
      tone: "neutral",
    });
  }

  return { pluginId: plugin.id, quality, events, episodes, nodeCells, daily, cohorts, findings };
}
