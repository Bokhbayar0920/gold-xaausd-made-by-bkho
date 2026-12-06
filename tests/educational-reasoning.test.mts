import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMarketContext, type Observation } from "../research/src/market-context.mts";
import { assessEvidence, compareInflationRates, competingExplanations, positioningShare } from "../research/src/educational-reasoning.mts";

const now = 100_000;
const row = (category: Observation["category"], name: string, value: number, observedAt = now, availableAt = now, source = "synthetic"): Observation => ({ category, name, value, observedAt, availableAt, source, status: "available", limitations: ["synthetic"] });
const measure = (value: number, unit: string, observedAt = now) => ({ value, unit, observedAt });

describe("educational evidence checks, synthetic only", () => {
  it("keeps four evidence categories without a combined market verdict", () => {
    const snapshot = createMarketContext([row("technical", "dispersion", 1), row("fundamental", "rate", 2), row("sentiment", "contracts", 3), row("intermarket", "index", 4)]).asOf(now);
    const items = assessEvidence(snapshot, { technical: ["dispersion"], fundamental: ["rate"], sentiment: ["contracts"], intermarket: ["index"] }, 3600);
    assert.deepEqual(items.map((item) => item.state), ["fresh", "fresh", "fresh", "fresh"]);
    assert.deepEqual(items.map((item) => item.category), ["technical", "fundamental", "sentiment", "intermarket"]);
    assert.equal("verdict" in items, false);
  });
  it("separates missing, future, stale and fresh states", () => {
    const snapshot = createMarketContext([row("fundamental", "old", 1, now - 7200), row("fundamental", "new", 2), row("fundamental", "later", 3, now, now + 1)], { fundamental: ["absent"] }).asOf(now);
    const items = assessEvidence(snapshot, { fundamental: ["absent", "old", "new", "later"] }, 3600);
    assert.deepEqual(items.map((item) => item.state), ["missing", "stale", "fresh", "missing"]); // shared context already withholds future rows
    const syntheticFuture = { ...snapshot, categories: { ...snapshot.categories, fundamental: [row("fundamental", "later", 3, now, now + 1)] } };
    assert.equal(assessEvidence(syntheticFuture, { fundamental: ["later"] }, 3600)[0].state, "future");
  });
  it("preserves independent-source disagreements", () => {
    const snapshot = createMarketContext([row("intermarket", "index", 1, now, now, "A"), row("intermarket", "index", 2, now, now, "B")]).asOf(now);
    assert.deepEqual(assessEvidence(snapshot, { intermarket: ["index"] }, 3600)[0], { category: "intermarket", name: "index", state: "conflicting", sources: ["A", "B"] });
  });
  it("catches the demonstrated rising-count, falling-share error", () => {
    const first = positioningShare(measure(100, "contracts"), measure(200, "contracts"));
    const later = positioningShare(measure(120, "contracts", now + 1), measure(300, "contracts", now + 1));
    assert.deepEqual([first, later], [{ status: "valid", value: 0.5 }, { status: "valid", value: 0.4 }]);
  });
  it("refuses invalid denominators and mismatched report dates", () => {
    assert.equal(positioningShare(measure(1, "contracts"), measure(0, "contracts")).status, "insufficient");
    assert.equal(positioningShare(measure(1, "contracts"), measure(2, "persons")).status, "insufficient");
    assert.equal(positioningShare(measure(1, "contracts"), measure(2, "contracts", now + 1)).status, "insufficient");
  });
  it("refuses CPI index levels as an inflation acceleration test", () => {
    assert.equal(compareInflationRates(measure(257, "CPI-index"), measure(258, "CPI-index", now + 1)).status, "insufficient");
    assert.deepEqual(compareInflationRates(measure(2, "year-over-year-percent"), measure(2.5, "year-over-year-percent", now + 1)), { status: "valid", value: 0.5 });
  });
  it("requires competing explanations and an explicit unresolved reason", () => {
    assert.deepEqual(competingExplanations(["dated macro context", "feed or liquidity effects"], "no intraday causal test").explanations.length, 2);
    assert.throws(() => competingExplanations(["one"], "uncertain"));
    assert.throws(() => competingExplanations(["a", "b"], ""));
  });
});
