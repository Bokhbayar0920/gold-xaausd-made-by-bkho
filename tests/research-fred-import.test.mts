// Phase 08.4 tests: synthetic fixtures only (no network, no real series).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CPIAUCSL, PAYEMS, coverage, dayEpoch, DFII10, december2019FomcStatement, parseAlfredInitialCsv, parseBroadDollarInitialCsv, parseFredCsv, parseFredJson, toObservations } from "../research/src/fred-import.mts";
import { createMarketContext, type Observation } from "../research/src/market-context.mts";
import { walkContext } from "../research/src/context-replay.mts";
import type { Series } from "../research/src/feed.mts";

const csv = "observation_date,DFII10\n2020-01-02,0.10\n2020-01-03,.\n2020-01-06,-0.05\n";
const json = JSON.stringify({ observations: [
  { realtime_start: "2020-01-03", realtime_end: "9999-12-31", date: "2020-01-02", value: "0.10" },
  { realtime_start: "2020-01-06", realtime_end: "9999-12-31", date: "2020-01-03", value: "." },
] });

describe("FRED import", () => {
  it("CPI and payroll first releases stay distinct from monthly periods; missing stays missing", () => {
    const cpi = parseAlfredInitialCsv("period_start_date,CPIAUCSL,realtime_start_date\n2019-11-01,257.936,2019-12-11\n2019-12-01,,2020-01-14\n", CPIAUCSL);
    const payroll = parseAlfredInitialCsv("period_start_date,PAYEMS,realtime_start_date\n2019-11-01,152252,2019-12-06\n", PAYEMS);
    assert.equal(cpi[0].date, "2019-11-01");
    assert.equal(cpi[0].vintageStart, "2019-12-11");
    assert.equal(cpi[0].availableAt, dayEpoch("2019-12-12") + 12 * 3600);
    assert.equal(payroll[0].availableAt, dayEpoch("2019-12-07") + 12 * 3600);
    const { observations: cpiObs } = toObservations(cpi);
    const { observations: payrollObs } = toObservations(payroll);
    assert.equal(cpiObs[1].status, "missing");
    assert.equal(cpiObs[1].value, null);
    const ctx = createMarketContext([...cpiObs, ...payrollObs], { fundamental: ["CPIAUCSL", "PAYEMS"] });
    const before = ctx.asOf(dayEpoch("2019-12-12") + 12 * 3600 - 1).categories.fundamental;
    assert.equal(before.find((o) => o.name === "CPIAUCSL")?.status, "missing");
    assert.equal(ctx.asOf(dayEpoch("2019-12-12") + 12 * 3600).categories.fundamental.find((o) => o.name === "CPIAUCSL")?.status, "available");
    assert.ok([...cpiObs, ...payrollObs].every((o) => !("lean" in o)));
  });

  it("documented Fed statement is absent before its public release and carries no lean", () => {
    const statement = december2019FomcStatement();
    const ctx = createMarketContext([statement], { fundamental: [statement.name] });
    assert.equal(statement.availableAt, dayEpoch("2019-12-11") + 19 * 3600);
    assert.equal(ctx.asOf(statement.availableAt - 1).categories.fundamental[0].status, "missing");
    assert.equal(ctx.asOf(statement.availableAt).categories.fundamental[0].status, "available");
    assert.match(statement.source, /federalreserve.gov/);
    assert.ok(!("lean" in statement));
  });
  it("CSV: keeps values and explicit missing; availability and vintage stay unknown", () => {
    const r = parseFredCsv(csv);
    assert.deepEqual(r.map((x) => x.value), [0.1, null, -0.05]);
    assert.ok(r.every((x) => x.availableAt === null && x.vintageStart === null));
    assert.equal(r[0].series.units, "Percent");
    assert.match(r[0].series.source, /FRED/);
    assert.deepEqual(coverage(r), { records: 3, missingValues: 1, firstDate: "2020-01-02", lastDate: "2020-01-06", withVintageDate: 0, availabilityVerified: 0, availabilityUnknown: 3 });
  });

  it("unknown availability is excluded from the context model with a reason, not guessed", () => {
    const { observations, excluded } = toObservations(parseFredCsv(csv));
    assert.equal(observations.length, 0);
    assert.equal(excluded.length, 3);
    assert.ok(excluded.every((e) => e.reason === "availability unknown"));
  });

  it("JSON without a first-seen declaration keeps availability unknown even with vintage dates", () => {
    const r = parseFredJson(json);
    assert.ok(r.every((x) => x.vintageStart !== null && x.availableAt === null));
  });

  it("first-seen vintages use the following 12:00 UTC boundary; no lean is set", () => {
    const r = parseFredJson(json, DFII10, { firstSeen: true });
    assert.equal(r[0].availableAt, dayEpoch("2020-01-04") + 12 * 3600);
    const { observations } = toObservations(r);
    assert.equal(observations.length, 2);
    assert.ok(observations.every((o) => o.category === "fundamental" && !("lean" in o)));
    assert.ok(observations[0].limitations.includes("units: Percent"));
    assert.equal(observations[1].status, "missing");
    assert.equal(observations[1].value, null);
  });

  it("only values whose vintage has begun are visible in replay", () => {
    const obs = toObservations(parseFredJson(json, DFII10, { firstSeen: true })).observations;
    const ctx = createMarketContext(obs, { fundamental: ["DFII10"] });
    const at = (d: string) => ctx.asOf(dayEpoch(d)).categories.fundamental[0] as Observation;
    assert.equal(at("2020-01-03").status, "missing"); // nothing available yet (explicit missing placeholder)
    assert.equal(at("2020-01-04").status, "missing");
    assert.equal((ctx.asOf(dayEpoch("2020-01-04") + 12 * 3600).categories.fundamental[0] as Observation).value, 0.1);
    assert.equal(at("2020-01-06").value, 0.1); // the "." observation is not yet available; the earlier value stands
  });

  it("ALFRED initial-release CSV keeps blank gaps and dates behind the US-safe boundary", () => {
    const rows = parseAlfredInitialCsv("period_start_date,DFII10,realtime_start_date\n2019-12-24,0.15,2019-12-26\n2019-12-25,,2019-12-27\n");
    assert.deepEqual(rows.map((r) => r.value), [0.15, null]);
    assert.deepEqual(rows.map((r) => r.vintageStart), ["2019-12-26", "2019-12-27"]);
    const { observations, excluded } = toObservations(rows);
    assert.equal(excluded.length, 0);
    assert.equal(observations.length, 2);
    assert.equal(observations[0].availableAt, dayEpoch("2019-12-27") + 12 * 3600);
    assert.equal(observations[1].status, "missing");
    const ctx = createMarketContext(observations, { fundamental: ["DFII10"] });
    assert.equal(ctx.asOf(dayEpoch("2019-12-27")).categories.fundamental[0].status, "missing");
    assert.equal((ctx.asOf(dayEpoch("2019-12-27") + 12 * 3600).categories.fundamental[0] as Observation).value, 0.15);
    assert.throws(() => parseAlfredInitialCsv("period_start_date,DFII10,realtime_start_date\n2019-12-24,1,\n"), /bad date/);
  });

  it("existing replay accepts ALFRED values only after the availability boundary and keeps gaps explicit", () => {
    const records = parseAlfredInitialCsv("period_start_date,DFII10,realtime_start_date\n2019-12-27,0.15,2019-12-30\n2019-12-30,0.18,2019-12-31\n2020-01-01,,2020-01-03\n");
    const { observations } = toObservations(records);
    assert.equal(observations[2].status, "missing");
    assert.equal(observations[2].value, null);
    const start = dayEpoch("2019-12-31") + 10 * 3600;
    const candles = Array.from({ length: 30 }, (_, i) => ({ time: start + i * 3600, open: 100, high: 101, low: 99, close: 100 }));
    const series: Series = { tf: "1H", candles, spreadUsd: candles.map(() => 0), offsetHours: candles.map(() => 0) };
    const steps = walkContext(series, dayEpoch("2020-01-02") + 18 * 3600, { stride: 1, external: observations, expected: { fundamental: ["DFII10"] } });
    const at = (time: number) => steps.find((s) => s.now === time)?.context.categories.fundamental[0] as Observation;
    assert.equal(at(dayEpoch("2020-01-01") + 11 * 3600).value, 0.15);
    assert.equal(at(dayEpoch("2020-01-01") + 12 * 3600).value, 0.18);
    assert.ok(steps.every((s) => s.context.categories.fundamental.every((o) => !("availableAt" in o) || o.availableAt <= s.now)));
  });

  it("broad dollar vintages retain their 2019 unit regimes and enter intermarket only when available", () => {
    const records = parseBroadDollarInitialCsv("period_start_date,DTWEXBGS,realtime_start_date\n2019-06-19,99,2019-06-20\n2019-06-21,,2019-06-24\n2019-06-24,101,2019-07-01\n");
    assert.deepEqual(records.map((r) => r.series.units), ["Index Jan 2, 2006=100", "Index Jan 2006=100", "Index Jan 2006=100"]);
    const { observations, excluded } = toObservations(records, "intermarket");
    assert.equal(excluded.length, 0);
    assert.ok(observations.every((o) => o.category === "intermarket" && !("lean" in o)));
    assert.equal(observations[1].status, "missing");
    assert.equal(observations[1].value, null);
    const context = createMarketContext(observations, { intermarket: ["DTWEXBGS"] });
    assert.equal(context.asOf(dayEpoch("2019-06-21") + 11 * 3600).categories.intermarket[0].status, "missing");
    const first = context.asOf(dayEpoch("2019-06-21") + 12 * 3600).categories.intermarket[0] as Observation;
    assert.equal(first.value, 99);
    assert.ok(first.limitations.includes("units: Index Jan 2, 2006=100"));
    assert.equal((context.asOf(dayEpoch("2019-06-25") + 12 * 3600).categories.intermarket[0] as Observation).value, null);
    assert.equal((context.asOf(dayEpoch("2019-07-02") + 12 * 3600).categories.intermarket[0] as Observation).value, 101);
  });

  it("availability before the observation date is excluded", () => {
    const r = parseFredJson(JSON.stringify({ observations: [{ realtime_start: "2019-12-30", date: "2020-01-02", value: "1" }] }), DFII10, { firstSeen: true });
    assert.deepEqual(toObservations(r).excluded, [{ date: "2020-01-02", reason: "availability precedes observation date" }]);
  });

  it("rejects malformed input", () => {
    assert.throws(() => parseFredCsv("date,DFII10\n"), /header/);
    assert.throws(() => parseFredCsv("observation_date,OTHER\n"), /header/);
    assert.throws(() => parseFredCsv("observation_date,DFII10\n2020-02-30,1\n"), /bad date/);
    assert.throws(() => parseFredCsv("observation_date,DFII10\n2020-01-02,abc\n"), /bad value/);
    assert.throws(() => parseFredCsv("observation_date,DFII10\n2020-01-02,1\n2020-01-02,2\n"), /duplicate/);
    assert.throws(() => parseFredCsv("observation_date,DFII10\n2020-01-02,1,2\n"), /bad row/);
    assert.throws(() => parseFredJson("{}"), /observations/);
    assert.throws(() => parseFredJson(JSON.stringify({ observations: [{ date: "2020-01-02" }] })), /string date and value/);
    assert.throws(() => parseFredJson(JSON.stringify({ observations: [{ date: "2020-01-02", value: "Infinity" }] })), /bad value/);
  });
});
