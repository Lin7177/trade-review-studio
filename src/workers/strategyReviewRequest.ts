import { getStrategyReviewPlugin } from "../strategy-review/registry";
import type { StrategyReviewPlugin } from "../strategy-review/types";

export const DEFAULT_STRATEGY_ID = "cb_intraday_rank_t0";

export interface StrategyReviewWorkerRequest {
  csvText: string;
  fileName: string;
  strategyId?: string;
}

/** Resolve an explicit registered strategy, preserving the legacy CB default. */
export function resolveStrategyReviewPlugin(strategyId?: string): StrategyReviewPlugin {
  const id = strategyId ?? DEFAULT_STRATEGY_ID;
  const plugin = getStrategyReviewPlugin(id);
  if (!plugin) throw new Error(`Unknown strategy review plugin: ${id}`);
  return plugin;
}
