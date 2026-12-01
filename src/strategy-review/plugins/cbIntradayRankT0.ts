import type { Trade } from "../../domain/types";
import type { ClassifiedTrade, ScheduledNode, StrategyReviewPlugin } from "../types";

const MORNING_NODES = ["10:00", "10:10", "10:20", "10:30", "10:40", "10:50", "11:00", "11:10", "11:20"];
const AFTERNOON_NODES = ["13:00", "13:10", "13:20", "13:30", "13:40", "13:50", "14:00", "14:10", "14:20"];

export const CB_INTRADAY_RANK_T0_NODES: ScheduledNode[] = [
  ...MORNING_NODES.map((time, index) => ({ index, time, session: "morning" as const })),
  ...AFTERNOON_NODES.map((time, offset) => ({ index: MORNING_NODES.length + offset, time, session: "afternoon" as const })),
];

const fillMinuteToNode = new Map(
  CB_INTRADAY_RANK_T0_NODES.map((node) => {
    const [hour, minute] = node.time.split(":").map(Number);
    // 13:01 BUY → scheduled 13:00 is an intentional strategy contract.
    return [`${String(hour).padStart(2, "0")}:${String(minute + 1).padStart(2, "0")}`, node.time];
  }),
);

function minuteOfDay(time: string) {
  const [hour, minute] = time.slice(0, 5).split(":").map(Number);
  return hour * 60 + minute;
}

function isOffcycleFillTime(time: string) {
  const minute = minuteOfDay(time);
  const inMorning = minute >= 10 * 60 + 2 && minute <= 11 * 60 + 30;
  const inAfternoon = minute >= 13 * 60 + 2 && minute <= 14 * 60 + 30;
  return (inMorning || inAfternoon) && !fillMinuteToNode.has(time.slice(0, 5));
}

export const cbIntradayRankT0Plugin: StrategyReviewPlugin = {
  id: "cb_intraday_rank_t0",
  name: "CB Intraday Rank T0",
  description: "18节点截面Rank增量建仓 / 节点间ReducePolicy / 尾盘归零",
  scheduledNodes: CB_INTRADAY_RANK_T0_NODES,
  classifyTrade(trade: Trade): ClassifiedTrade {
    const hhmm = trade.time.slice(0, 5);
    const scheduledNode = fillMinuteToNode.get(hhmm);
    if (trade.side === "buy" && scheduledNode) {
      return { ...trade, eventKind: "node_buy", scheduledNode, evidence: "Assumed" };
    }
    if (trade.side === "sell" && hhmm === "14:56") {
      return { ...trade, eventKind: "eod_sell", evidence: "Assumed" };
    }
    if (trade.side === "sell" && isOffcycleFillTime(hhmm)) {
      return { ...trade, eventKind: "offcycle_sell", evidence: "Assumed" };
    }
    if (trade.side === "buy") return { ...trade, eventKind: "unexpected_buy", evidence: "Observed" };
    if (trade.side === "sell") return { ...trade, eventKind: "unexpected_sell", evidence: "Observed" };
    return { ...trade, eventKind: "unknown", evidence: "Unavailable" };
  },
};
