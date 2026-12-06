// Phase 08.6.1: synthetic fixtures only; the mixed raw file and real prefix are never opened.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { APPROVED_H1_PREFIX, assertApprovedDevelopmentPath, parseVerifiedDevelopmentH1, readVerifiedDevelopmentH1 } from "../research/src/development-artifact.mts";

const fixture = (times: number[]) => JSON.stringify({ meta: { point: 0.01 }, rows: times.map((t) => [t, 1, 2, 0.5, 1.5, 10, 1, 0]) });
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

describe("development artifact guard", () => {
  it("rejects a mixed or unapproved path before any read", () => {
    let reads = 0;
    const read = () => { reads++; return fixture([1]); };
    assert.throws(() => readVerifiedDevelopmentH1(resolve("synthetic", "raw", "H1.json"), read, (p) => p), /unapproved or mixed/);
    assert.equal(reads, 0);
  });

  it("rejects a path redirected to another file before any read", () => {
    let reads = 0;
    assert.throws(() => readVerifiedDevelopmentH1(APPROVED_H1_PREFIX, () => { reads++; return fixture([1]); }, () => resolve("synthetic", "raw", "H1.json")), /redirects/);
    assert.equal(reads, 0);
  });

  it("accepts only a pinned, ordered, bounded synthetic artifact", () => {
    assert.doesNotThrow(() => assertApprovedDevelopmentPath(APPROVED_H1_PREFIX, APPROVED_H1_PREFIX, (p) => p));
    const good = fixture([100, 200]);
    assert.deepEqual(parseVerifiedDevelopmentH1(good, hash(good), 300).rows.map((r) => r[0]), [100, 200]);
    assert.throws(() => parseVerifiedDevelopmentH1(good, "0".repeat(64), 300), /hash mismatch/);
    const future = fixture([100, 300]);
    assert.throws(() => parseVerifiedDevelopmentH1(future, hash(future), 300), /time boundary/);
    const duplicate = fixture([100, 100]);
    assert.throws(() => parseVerifiedDevelopmentH1(duplicate, hash(duplicate), 300), /time boundary/);
  });
});
