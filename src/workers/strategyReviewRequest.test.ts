import { describe, expect, it } from "vitest";
import { DEFAULT_STRATEGY_ID, resolveStrategyReviewPlugin } from "./strategyReviewRequest";

describe("strategy review worker selection", () => {
  it("resolves a registered custom strategy ID and keeps the legacy default", () => {
    expect(resolveStrategyReviewPlugin("example_minimal").id).toBe("example_minimal");
    expect(resolveStrategyReviewPlugin().id).toBe(DEFAULT_STRATEGY_ID);
  });

  it("rejects an unregistered strategy instead of silently falling back", () => {
    expect(() => resolveStrategyReviewPlugin("not_registered")).toThrow("Unknown strategy review plugin: not_registered");
  });
});
