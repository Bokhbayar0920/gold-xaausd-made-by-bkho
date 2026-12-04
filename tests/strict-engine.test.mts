// The Strict Trend engine (flag, false breakout, perfect order: Murphy and Lien) must not drift:
// its output on fixed synthetic markets equals the golden snapshot. Regenerate deliberately with
// `node --import ./tests/register.mjs tests/fixtures/make-strict-golden.mts` after an intended change.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { DETECTORS } from "../lib/signal/setups/detectors.ts";
import { STRICT_PATTERNS } from "../lib/signal/setups/types.ts";
import { strictSnapshot } from "./fixtures/make-strict-golden.mts";

describe("Strict Trend engine", () => {
  it("matches the golden snapshot", () => {
    const golden = JSON.parse(readFileSync(new URL("./fixtures/strict-golden.json", import.meta.url), "utf8"));
    assert.deepEqual(JSON.parse(JSON.stringify(strictSnapshot())), golden);
  });

  it("has only the book patterns (Murphy, Lien): no Brooks, no SMC", () => {
    assert.deepEqual([...STRICT_PATTERNS], ["flag", "false-breakout", "perfect-order"]);
    assert.equal(DETECTORS.length, STRICT_PATTERNS.length);
  });

  it("offers no multi-day setups: only scalp and day charts trade", () => {
    const snap = strictSnapshot() as Record<string, { scans: Record<string, unknown>; modes: Record<string, unknown> }>;
    for (const v of Object.values(snap)) {
      assert.deepEqual(Object.keys(v.modes).sort(), ["day", "scalp"]);
      for (const tf of ["4H", "1D", "1W"]) assert.equal(tf in v.scans, false);
    }
  });
});
