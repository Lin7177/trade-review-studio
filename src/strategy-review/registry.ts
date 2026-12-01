import { cbIntradayRankT0Plugin } from "./plugins/cbIntradayRankT0";
import { exampleMinimalPlugin } from "./plugins/exampleMinimal";
import type { StrategyReviewPlugin } from "./types";

const plugins: StrategyReviewPlugin[] = [cbIntradayRankT0Plugin, exampleMinimalPlugin];

export function listStrategyReviewPlugins() {
  return plugins;
}

export function getStrategyReviewPlugin(id: string) {
  return plugins.find((plugin) => plugin.id === id);
}
