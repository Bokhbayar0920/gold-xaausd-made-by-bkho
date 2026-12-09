import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bonferroniAlpha, edgeVerdict, simsNeeded, type EdgeInput } from "../evaluation/research-log/edge-rule.mts";

const good: EdgeInput = { n: 400, avgR: 0.15, ci95: { lo: 0.05, hi: 0.25 }, halves: [0.12, 0.2], nullP: 0.0002, sims: 5000, totalVariants: 87 };

describe("edge rule", () => {
  it("Bonferroni bar and the number of random versions needed scale with the variant count", () => {
    assert.equal(bonferroniAlpha(100), 0.0005);
    assert.equal(simsNeeded(87), 3480);
    assert.equal(simsNeeded(1), 40);
  });
  it("a strategy meeting every condition is only a CANDIDATE", () => {
    assert.equal(edgeVerdict(good).verdict, "CANDIDATE");
  });
  it("p > 0.05 is a permanent DISCARD whatever else looks good", () => {
    assert.equal(edgeVerdict({ ...good, nullP: 0.06 }).verdict, "DISCARD");
  });
  for (const [name, patch] of [
    ["n below 200", { n: 150 }],
    ["mean net R not positive", { avgR: 0 }],
    ["CI lower bound not above 0", { ci95: { lo: -0.01, hi: 0.3 } }],
    ["a half not positive", { halves: [0.2, -0.01] as const }],
    ["p does not clear the Bonferroni bar", { nullP: 0.002 }],
  ] as const) {
    it(`FAIL: ${name}`, () => {
      const r = edgeVerdict({ ...good, ...patch });
      assert.equal(r.verdict, "FAIL");
      assert.ok(r.failed.length >= 1);
    });
  }
  it("too few random versions to resolve the bar is INCONCLUSIVE, not a pass", () => {
    assert.equal(edgeVerdict({ ...good, sims: 500 }).verdict, "INCONCLUSIVE");
  });
  it("public2:V08 (n 1617, net R 0.000 [-0.071, 0.071], halves 0.007 / -0.017, p 0.002, 500 sims, 87 variants) is not a candidate", () => {
    const r = edgeVerdict({ n: 1617, avgR: 0.0003, ci95: { lo: -0.071, hi: 0.071 }, halves: [0.007, -0.017], nullP: 0.002, sims: 500, totalVariants: 87 });
    assert.equal(r.verdict, "FAIL");
    assert.ok(r.failed.length >= 2);
  });
});
