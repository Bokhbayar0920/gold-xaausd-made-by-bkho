// Synthetic fixtures only. Official 2019 values and the guarded candle artifact are not opened here.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CFTC_GOLD_NAMES, cftcGoldObservations, parseVerifiedCftcGoldCsv } from "../research/src/cftc-import.mts";
import { dayEpoch } from "../research/src/fred-import.mts";
import { createMarketContext, type Observation } from "../research/src/market-context.mts";

const base = "report_date,release_date,open_interest,managed_money_long,managed_money_short,managed_money_spreading,source_url\n";
const url = "https://www.cftc.gov/sites/default/files/files/dea/cotarchives/2019/futures/other_lf123019.htm";

describe("CFTC gold futures-only import", () => {
  it("uses the verified publication date rather than the Tuesday report date or presumed Friday", () => {
    const rows = parseVerifiedCftcGoldCsv(base + `2019-12-24,2019-12-30,1000,200,100,50,${url}\n`);
    const { observations, excluded } = cftcGoldObservations(rows);
    assert.equal(excluded.length, 0);
    assert.equal(observations.length, 4);
    assert.equal(observations[0].observedAt, dayEpoch("2019-12-24"));
    assert.equal(observations[0].availableAt, dayEpoch("2019-12-31") + 12 * 3600);
    const context = createMarketContext(observations, { sentiment: [...CFTC_GOLD_NAMES] });
    assert.ok(context.asOf(dayEpoch("2019-12-27") + 20 * 3600).categories.sentiment.every((o) => o.status === "missing"));
    assert.ok(context.asOf(dayEpoch("2019-12-31") + 12 * 3600).categories.sentiment.every((o) => o.status === "available"));
    assert.deepEqual(observations.map((o) => o.value), [1000, 200, 100, 50]);
    assert.ok(observations.every((o) => !("lean" in o) && o.source.includes("088691") && o.limitations.some((l) => l.includes("not OTC XAUUSD"))));
  });

  it("excludes unknown release dates and keeps blank counts explicitly missing", () => {
    const rows = parseVerifiedCftcGoldCsv(base + `2019-12-17,,1000,200,100,50,${url}\n2019-12-24,2019-12-30,1000,,100,50,${url}\n`);
    const { observations, excluded } = cftcGoldObservations(rows);
    assert.deepEqual(excluded, [{ reportDate: "2019-12-17", reason: "historical release date unverified" }]);
    assert.equal(observations.length, 4);
    assert.equal((observations.find((o) => o.name === "CMX-gold-managed-money-long") as Observation).status, "missing");
    assert.equal((observations.find((o) => o.name === "CMX-gold-managed-money-long") as Observation).value, null);
  });

  it("rejects malformed counts, duplicate reports and nonofficial sources", () => {
    assert.throws(() => parseVerifiedCftcGoldCsv(base + `2019-12-24,2019-12-30,1.2,2,3,4,${url}\n`), /invalid CFTC contract count/);
    assert.throws(() => parseVerifiedCftcGoldCsv(base + `2019-12-24,2019-12-30,1,2,3,4,${url}\n2019-12-24,2019-12-30,1,2,3,4,${url}\n`), /duplicate/);
    assert.throws(() => parseVerifiedCftcGoldCsv(base + "2019-12-24,2019-12-30,1,2,3,4,https://example.com/report.htm\n"), /unverified CFTC source/);
  });
});
