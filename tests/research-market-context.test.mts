// Phase 08.2 tests: synthetic fixtures only.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Candle } from "../lib/types.ts";
import { createMarketContext, type Observation } from "../research/src/market-context.mts";
import { createReplay } from "../research/src/replay.mts";
import type { Series } from "../research/src/feed.mts";

const P = 3600;
const T0 = 1000 * P;
const obs = (o: Partial<Observation> & Pick<Observation, "category" | "name">): Observation => ({
  value: 1, status: "available", source: "synthetic", observedAt: T0, availableAt: T0, limitations: ["synthetic fixture"], ...o,
});

describe("market context", () => {
  it("keeps the four categories separate and records provenance", () => {
    const ctx = createMarketContext([
      obs({ category: "technical", name: "trend", lean: "bullish" }),
      obs({ category: "fundamental", name: "real-yield", value: "2.1%", observedAt: T0 - 100, availableAt: T0 }),
      obs({ category: "sentiment", name: "positioning" }),
      obs({ category: "intermarket", name: "usd-index" }),
    ]);
    const s = ctx.asOf(T0);
    assert.deepEqual(Object.keys(s.categories), ["technical", "fundamental", "sentiment", "intermarket"]);
    for (const c of Object.values(s.categories)) assert.equal(c.length, 1);
    const f = s.categories.fundamental[0] as Observation;
    assert.equal(f.source, "synthetic");
    assert.equal(f.observedAt, T0 - 100);
    assert.deepEqual(f.limitations, ["synthetic fixture"]);
  });

  it("future information is unreachable until it is available", () => {
    const ctx = createMarketContext([obs({ category: "fundamental", name: "cpi", observedAt: T0, availableAt: T0 + 5 * P })]);
    assert.equal(ctx.asOf(T0 + 5 * P - 1).categories.fundamental.length, 0);
    assert.equal(ctx.asOf(T0 + 5 * P).categories.fundamental.length, 1);
    assert.equal(ctx.asOf(NaN).categories.fundamental.length, 0);
  });

  it("uses the revision known at that time, not the later one", () => {
    const ctx = createMarketContext([
      obs({ category: "fundamental", name: "gdp", value: 1, availableAt: T0 }),
      obs({ category: "fundamental", name: "gdp", value: 2, availableAt: T0 + 10 * P }),
    ]);
    assert.equal((ctx.asOf(T0 + P).categories.fundamental[0] as Observation).value, 1);
    assert.equal((ctx.asOf(T0 + 10 * P).categories.fundamental[0] as Observation).value, 2);
  });

  it("missing data is explicit, never fabricated", () => {
    const ctx = createMarketContext([obs({ category: "sentiment", name: "cot", value: null, status: "missing" })], { sentiment: ["cot", "survey"], intermarket: ["usd-index"] });
    const s = ctx.asOf(T0);
    assert.equal(s.categories.sentiment.find((o) => o.name === "cot")?.status, "missing");
    assert.deepEqual(s.categories.sentiment.find((o) => o.name === "survey"), { category: "sentiment", name: "survey", status: "missing", reason: "no observation available at this time" });
    assert.equal(s.categories.intermarket[0].status, "missing");
    assert.equal(createMarketContext([]).asOf(T0).categories.technical.length, 0);
  });

  it("conflicts are listed without a net direction", () => {
    const ctx = createMarketContext([
      obs({ category: "technical", name: "trend", lean: "bullish" }),
      obs({ category: "technical", name: "momentum", lean: "bearish" }),
      obs({ category: "sentiment", name: "positioning", lean: "bullish" }),
    ]);
    const s = ctx.asOf(T0);
    assert.deepEqual(s.conflicts[0], { scope: "technical", bullish: ["trend"], bearish: ["momentum"] });
    assert.ok(s.conflicts.some((c) => c.scope === "cross-category"));
    assert.ok(!("direction" in s) && !("verdict" in s) && !("signal" in s));
    // agreement or neutrality is not a conflict
    assert.deepEqual(createMarketContext([obs({ category: "technical", name: "a", lean: "bullish" }), obs({ category: "sentiment", name: "b", lean: "neutral" })]).asOf(T0).conflicts, []);
  });

  it("rejects malformed observations", () => {
    const bad: Observation[] = [
      obs({ category: "technical", name: "x", availableAt: T0 - 1 }),
      obs({ category: "technical", name: "x", observedAt: NaN }),
      obs({ category: "technical", name: "x", value: null }),
      obs({ category: "technical", name: "x", status: "missing" }),
      obs({ category: "technical", name: "x", value: Infinity }),
      obs({ category: "technical", name: "", }),
      obs({ category: "technical", name: "x", source: "" }),
      obs({ category: "nope" as never, name: "x" }),
    ];
    for (const b of bad) assert.throws(() => createMarketContext([b]));
  });

  it("returns copies: mutating a snapshot or the input changes nothing", () => {
    const input = [obs({ category: "technical", name: "t" })];
    const ctx = createMarketContext(input);
    input[0].limitations.push("tampered");
    (ctx.asOf(T0).categories.technical[0] as Observation).limitations.push("tampered");
    assert.deepEqual((ctx.asOf(T0).categories.technical[0] as Observation).limitations, ["synthetic fixture"]);
  });

  it("follows a development-period replay without seeing later information", () => {
    const candles: Candle[] = Array.from({ length: 10 }, (_, i) => ({ time: T0 + i * P, open: 100, high: 101, low: 99, close: 100 }));
    const series: Series = { tf: "1H", candles, spreadUsd: candles.map(() => 0.3), offsetHours: candles.map(() => 2) };
    const r = createReplay(series, T0 + 6 * P); // bars 0..5 closed by the cut
    const ctx = createMarketContext([obs({ category: "fundamental", name: "event", availableAt: T0 + 3 * P, observedAt: T0 + 3 * P })], { fundamental: ["event"] });
    assert.equal(ctx.atReplay(r).categories.fundamental[0].status, "missing"); // before any step
    r.step(); // bar 0 closes at T0 + P
    assert.equal(ctx.atReplay(r).categories.fundamental[0].status, "missing");
    while (r.step());
    assert.equal(ctx.atReplay(r).categories.fundamental[0].status, "available"); // now = T0 + 6P >= T0 + 3P
  });

  it("independent sources with identical category, name and availability are both kept, in any input order", () => {
    const a = obs({ category: "sentiment", name: "positioning", source: "provider-A", lean: "bullish", value: 1 });
    const b = obs({ category: "sentiment", name: "positioning", source: "provider-B", lean: "bearish", value: 2 });
    for (const input of [[a, b], [b, a]]) {
      const s = createMarketContext(input).asOf(T0);
      assert.deepEqual(s.categories.sentiment.map((o) => (o as Observation).source), ["provider-A", "provider-B"]);
      assert.deepEqual(s.conflicts, [{ scope: "sentiment", bullish: ["positioning"], bearish: ["positioning"] }]);
    }
  });

  it("revisions are selected within one source only", () => {
    const ctx = createMarketContext([
      obs({ category: "fundamental", name: "gdp", source: "A", value: 1, availableAt: T0 }),
      obs({ category: "fundamental", name: "gdp", source: "B", value: 10, availableAt: T0 }),
      obs({ category: "fundamental", name: "gdp", source: "A", value: 2, availableAt: T0 + P }),
    ]);
    const vals = (t: number) => ctx.asOf(t).categories.fundamental.map((o) => (o as Observation).value);
    assert.deepEqual(vals(T0), [1, 10]);
    assert.deepEqual(vals(T0 + P), [2, 10]); // A revised, B untouched
  });

  it("conflict lists do not depend on input order", () => {
    const list = [
      obs({ category: "technical", name: "trend", lean: "bullish" }),
      obs({ category: "technical", name: "ema", lean: "bullish" }),
      obs({ category: "technical", name: "momentum", lean: "bearish" }),
      obs({ category: "intermarket", name: "usd", lean: "bearish" }),
    ];
    assert.deepEqual(createMarketContext(list).asOf(T0), createMarketContext([...list].reverse()).asOf(T0));
  });

  it("mutating the expected-names arrays after construction cannot change snapshots", () => {
    const expected = { sentiment: ["survey"] };
    const ctx = createMarketContext([], expected);
    expected.sentiment.push("extra");
    expected.sentiment[0] = "renamed";
    assert.deepEqual(ctx.asOf(T0).categories.sentiment.map((o) => o.name), ["survey"]);
  });
});
