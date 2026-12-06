import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { historicalCase } from "../lib/historical-case.ts";

describe("fixed historical research snapshot", () => {
  it("contains only source-dated observations available at the recorded snapshot", () => {
    const c = historicalCase;
    assert.equal(c.asOf, "2019-12-31T19:00:00Z");
    assert.equal(c.observations.length, 9);
    for (const row of c.observations) {
      assert.ok(Date.parse(row.available) <= Date.parse(c.asOf), row.label);
      assert.ok(row.observed && row.published && row.source && row.url && row.note, row.label);
      assert.match(row.url, /^https:\/\//);
      assert.ok(row.units);
      assert.equal("lean" in row, false);
    }
    assert.ok(c.withheld.every((row) => Date.parse(row.available) > Date.parse(c.asOf)));
  });

  it("keeps source and missing-data boundaries visible", () => {
    const c = historicalCase;
    assert.ok(c.missing.some((item) => item.includes("consensus")));
    assert.ok(c.missing.some((item) => item.includes("OTC XAUUSD")));
    assert.ok(c.technical.source.includes("extracted in 2026"));
    assert.ok(c.observations.some((row) => row.label.includes("DFII10") && row.observed !== row.published));
    assert.ok(c.observations.some((row) => row.label.includes("CPI") && row.note.includes("not an inflation rate")));
  });
});
