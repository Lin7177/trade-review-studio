/// <reference lib="webworker" />

import { aggregateDaily, summarizeDataset } from "../analytics/aggregate";
import { reconstructRoundTrips } from "../analytics/roundTrips";
import { parseAccountTradeCsv } from "../data-adapters/accountTradeCsv";
import { analyzeStrategyTrades } from "../strategy-review/analyze";
import { resolveStrategyReviewPlugin, type StrategyReviewWorkerRequest } from "./strategyReviewRequest";

self.onmessage = (event: MessageEvent<StrategyReviewWorkerRequest>) => {
  try {
    const plugin = resolveStrategyReviewPlugin(event.data.strategyId);
    self.postMessage({ type: "progress", progress: 18, message: "正在校验字段…" });
    const parsed = parseAccountTradeCsv(event.data.csvText);
    self.postMessage({ type: "progress", progress: 52, message: "正在重建多空持仓…" });
    const reconstruction = reconstructRoundTrips(parsed.trades);
    self.postMessage({ type: "progress", progress: 82, message: "正在汇总跨日收益…" });
    const daily = aggregateDaily(parsed.trades, reconstruction);
    const summary = summarizeDataset(parsed.trades, reconstruction, daily);
    self.postMessage({ type: "progress", progress: 92, message: `正在建立${plugin.scheduledNodes.length}节点与持仓路径索引…` });
    const strategyReview = analyzeStrategyTrades(parsed.trades, plugin);
    self.postMessage({
      type: "complete",
      payload: {
        fileName: event.data.fileName,
        ...parsed,
        reconstruction,
        daily,
        summary,
        strategyReview,
      },
    });
  } catch (error) {
    self.postMessage({
      type: "error",
      message: error instanceof Error ? error.message : "无法解析该文件",
    });
  }
};

export {};
