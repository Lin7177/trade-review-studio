import type { Trade } from "../../domain/types";
import type { ClassifiedTrade, ScheduledNode, StrategyReviewPlugin } from "../types";

/**
 * Small, deliberately explicit plugin used by the extension guide and tests.
 * It demonstrates the review contract without claiming to be a production
 * strategy or exposing private model thresholds.
 */
export const EXAMPLE_MINIMAL_NODES: ScheduledNode[] = [
  { index: 0, time: "10:00", session: "morning" },
  { index: 1, time: "10:10", session: "morning" },
  { index: 2, time: "14:00", session: "afternoon" },
];

const fillMinuteToNode = new Map(
  EXAMPLE_MINIMAL_NODES.map((node) => {
    const [hour, minute] = node.time.split(":").map(Number);
    return [`${String(hour).padStart(2, "0")}:${String(minute + 1).padStart(2, "0")}`, node.time];
  }),
);

function minuteOfDay(time: string) {
  const [hour, minute] = time.slice(0, 5).split(":").map(Number);
  return hour * 60 + minute;
}

function isIntradaySession(time: string) {
  const minute = minuteOfDay(time);
  return (minute >= 602 && minute <= 690) || (minute >= 782 && minute <= 870);
}

export const exampleMinimalPlugin: StrategyReviewPlugin = {
  id: "example_minimal",
  name: "Example Minimal Strategy",
  description: "最小可运行扩展示例：节点买入、节点间卖出、尾盘归零",
  scheduledNodes: EXAMPLE_MINIMAL_NODES,
  classifyTrade(trade: Trade): ClassifiedTrade {
    const hhmm = trade.time.slice(0, 5);
    const scheduledNode = fillMinuteToNode.get(hhmm);
    if (trade.side === "buy" && scheduledNode) {
      return { ...trade, eventKind: "node_buy", scheduledNode, evidence: "Assumed" };
    }
    if (trade.side === "sell" && hhmm === "14:56") {
      return { ...trade, eventKind: "eod_sell", evidence: "Assumed" };
    }
    if (trade.side === "sell" && isIntradaySession(hhmm)) {
      return { ...trade, eventKind: "offcycle_sell", evidence: "Assumed" };
    }
    if (trade.side === "buy") {
      return { ...trade, eventKind: "unexpected_buy", evidence: "Observed" };
    }
    if (trade.side === "sell") {
      return { ...trade, eventKind: "unexpected_sell", evidence: "Observed" };
    }
    return { ...trade, eventKind: "unknown", evidence: "Unavailable" };
  },
};
