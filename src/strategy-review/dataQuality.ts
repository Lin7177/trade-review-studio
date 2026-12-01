import type { Trade } from "../domain/types";
import type { QualityIssue, QualityReport, StrategyReviewPlugin } from "./types";

function exactKey(trade: Trade) {
  return [trade.datetime, trade.instrumentId, trade.side, trade.quantity, trade.price, trade.fee].join("|");
}

function roundedRate(trade: Trade) {
  return trade.notional > 0 ? Number((trade.fee / trade.notional).toFixed(8)) : 0;
}

export function inspectTradeQuality(trades: Trade[], plugin: StrategyReviewPlugin): QualityReport {
  const issues: QualityIssue[] = [];
  const multiplicities = new Map<string, number>();
  trades.forEach((trade) => multiplicities.set(exactKey(trade), (multiplicities.get(exactKey(trade)) ?? 0) + 1));
  const counts = [...multiplicities.values()];
  const exactDuplicateRows = counts.reduce((sum, count) => sum + Math.max(0, count - 1), 0);
  const fullTableMultiplier = counts.length && counts.every((count) => count === counts[0]) && counts[0] > 1 ? counts[0] : null;

  if (fullTableMultiplier) {
    issues.push({
      id: "full-table-multiplier",
      severity: "blocking",
      title: `疑似整表重复 ${fullTableMultiplier} 次`,
      detail: "所有唯一成交记录具有完全相同的重复倍数。保留原始文件，确认工作视图后再分析。",
      count: exactDuplicateRows,
      evidence: "Observed",
    });
  } else if (exactDuplicateRows) {
    issues.push({
      id: "exact-duplicates",
      severity: "warning",
      title: "存在完全相同的成交行",
      detail: "缺少order/fill ID时不能自动判断这些记录是重复导出还是真实双fill。",
      count: exactDuplicateRows,
      evidence: "Observed",
    });
  }

  const originalOrder = [...trades].sort((a, b) => a.rowNumber - b.rowNumber);
  let timeRegressions = 0;
  for (let index = 1; index < originalOrder.length; index += 1) {
    if (originalOrder[index].timestamp < originalOrder[index - 1].timestamp) timeRegressions += 1;
  }
  if (timeRegressions) {
    issues.push({
      id: "time-regressions",
      severity: "warning",
      title: "原始成交顺序存在时间倒退",
      detail: "分析使用时间和原始行号稳定排序，原始行号仍保留用于审计。",
      count: timeRegressions,
      evidence: "Observed",
    });
  }

  const groups = new Map<string, Trade[]>();
  trades.forEach((trade) => {
    const key = `${trade.date}|${trade.instrumentId}`;
    groups.set(key, [...(groups.get(key) ?? []), trade]);
  });
  let negativeInventoryEvents = 0;
  let nonFlatInstrumentDays = 0;
  groups.forEach((group) => {
    let position = 0;
    group.sort((a, b) => a.timestamp - b.timestamp || a.rowNumber - b.rowNumber).forEach((trade) => {
      position += trade.side === "buy" ? trade.quantity : -trade.quantity;
      if (position < -1e-9) negativeInventoryEvents += 1;
    });
    if (Math.abs(position) > 1e-9) nonFlatInstrumentDays += 1;
  });
  if (negativeInventoryEvents) {
    issues.push({
      id: "negative-inventory",
      severity: "blocking",
      title: "出现负库存",
      detail: "当前策略是纯现金多头，负库存会使Episode和收益会计失效。",
      count: negativeInventoryEvents,
      evidence: "Reconciled",
    });
  }
  if (nonFlatInstrumentDays) {
    issues.push({
      id: "non-flat-day-end",
      severity: "warning",
      title: "存在日终未归零持仓",
      detail: "未闭环路径不会进入正式的日内已实现现金盈亏。",
      count: nonFlatInstrumentDays,
      evidence: "Reconciled",
    });
  }

  const classified = trades.map((trade) => plugin.classifyTrade(trade));
  const unexpected = classified.filter((trade) => trade.eventKind === "unexpected_buy" || trade.eventKind === "unexpected_sell");
  if (unexpected.length) {
    issues.push({
      id: "unexpected-session-events",
      severity: "warning",
      title: "成交不符合策略时间语法",
      detail: "发现节点外BUY或节点时刻SELL，需要逐笔核对策略版本和撮合方式。",
      count: unexpected.length,
      evidence: "Observed",
    });
  }

  const feeRates = [...new Set(trades.map(roundedRate))].sort((a, b) => a - b);
  if (feeRates.length > 1) {
    issues.push({
      id: "fee-rate-segments",
      severity: "info",
      title: "检测到多段隐含费率",
      detail: "现金流分解使用CSV逐笔fee，不根据文件名或当前配置推断费用。",
      count: feeRates.length,
      evidence: "Observed",
    });
  }

  return {
    issues,
    blockingCount: issues.filter((issue) => issue.severity === "blocking").length,
    exactDuplicateRows,
    fullTableMultiplier,
    timeRegressions,
    negativeInventoryEvents,
    nonFlatInstrumentDays,
    feeRates,
  };
}
