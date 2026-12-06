import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMarketContext, type Observation } from "../research/src/market-context.mts";
import { historicalFrame } from "../research/src/historical-replay-view.mts";

const first = 1_600_000_000;
const eligible: Observation = { category: "fundamental", name: "dated", value: 1, status: "available", source: "synthetic source", observedAt: first - 86400, availableAt: first, limitations: ["synthetic"] };
const later: Observation = { ...eligible, name: "later", value: 2, availableAt: first + 3600 };
const context = createMarketContext([eligible, later], { fundamental: ["dated", "later"] });
const data = {
  first: 0,
  candles: [
    { time: first - 3600, open: 10, high: 12, low: 9, close: 11 },
    { time: first, open: 11, high: 13, low: 10, close: 12 },
  ],
  steps: [
    { now: first, context: context.asOf(first) },
    { now: first + 3600, context: context.asOf(first + 3600) },
  ],
};

describe("historical presentation boundary", () => {
  it("shows completed candles and only the context available at the selected UTC close", () => {
    const early = historicalFrame(data, 0);
    assert.equal(early.bars.length, 1);
    assert.equal(early.categories.fundamental.find((o) => o.name === "dated")?.status, "available");
    assert.deepEqual(early.categories.fundamental.find((o) => o.name === "later"), { name: "later", status: "missing", reason: "no observation available at this time" });
    assert.equal("open" in early.bars[0], false);
    assert.equal("close" in early.bars[0], false);
    const laterFrame = historicalFrame(data, 1);
    assert.equal(laterFrame.bars.length, 2);
    assert.equal(laterFrame.categories.fundamental.find((o) => o.name === "later")?.status, "available");
  });

  it("rejects invalid steps or a future candle rather than showing it", () => {
    assert.throws(() => historicalFrame(data, -1));
    assert.throws(() => historicalFrame(data, 2));
    assert.throws(() => historicalFrame({ ...data, candles: [{ ...data.candles[0], time: first }] }, 0), /future candle/);
  });
});
