// Phase 08.6/08.7: offline historical context walk using verified, git-ignored ALFRED initial-release data.
// The H1 input is a bounded pre-2020 prefix prepared without reading sealed rows. No strategy or signal is run.
// node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/src/run-alfred-context-replay.mts
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { CFTC_GOLD_NAMES, cftcGoldObservations, parseVerifiedCftcGoldCsv } from "./cftc-import.mts";
import { CPIAUCSL, PAYEMS, december2019FomcStatement, parseAlfredInitialCsv, parseBroadDollarInitialCsv, toObservations } from "./fred-import.mts";
import { walkContext } from "./context-replay.mts";
import { readVerifiedDevelopmentH1 } from "./development-artifact.mts";
import { serverOffsetHours } from "./time.mts";
import type { Series } from "./feed.mts";
import { createMarketContext, type Observation } from "./market-context.mts";

function ensure(condition: unknown, message = "context replay check failed"): asserts condition {
  if (!condition) throw new Error(message);
}
function equal(actual: unknown, expected: unknown): void {
  if (actual !== expected) throw new Error(`context replay check failed: ${String(actual)} != ${String(expected)}`);
}

const data = new URL("../data/fred/phase-08-6/", import.meta.url);
const usdData = new URL("../data/fred/phase-08-7/", import.meta.url);
const eventData = new URL("../data/fred/phase-08-8/", import.meta.url);
const cftcData = new URL("../data/cftc/phase-08-9/", import.meta.url);
const cut = Date.parse("2020-01-01T00:00:00Z") / 1000;
const developmentCut = Date.parse("2024-05-12T00:00:00Z") / 1000;

for (let year = 2009; year <= 2024; year++) {
  const readme = readFileSync(new URL(`README-${year}.txt`, data), "utf8");
  for (const expected of ["Series ID: DFII10", "Output Format: Observations, Initial Release Only", "Board of Governors of the Federal Reserve System (US)", "H.15 Selected Interest Rates", "Percent", "Daily"]) {
    ensure(readme.includes(expected), `ALFRED README ${year}: missing ${expected}`);
  }
}

const records = parseAlfredInitialCsv(readFileSync(new URL("DFII10-initial-development.csv", data), "utf8"));
ensure(records.every((r) => r.date >= "2009-01-01" && r.date < "2024-05-12" && r.vintageStart !== null && r.vintageStart < "2024-05-12" && r.availableAt !== null && r.availableAt <= developmentCut));
const { observations, excluded } = toObservations(records);
equal(excluded.length, 0);
equal(observations.length, records.length);
ensure(observations.every((o) => !("lean" in o) && o.availableAt >= o.observedAt));
const missing = observations.filter((o) => o.status === "missing");
ensure(missing.every((o) => o.value === null));

const usdReadme = readFileSync(new URL("README.txt", usdData), "utf8");
for (const expected of ["Series ID: DTWEXBGS", "Output Format: Observations, Initial Release Only", "Board of Governors of the Federal Reserve System (US)", "H.10 Foreign Exchange Rates", "Index Jan 2, 2006=100", "Index Jan 2006=100", "Daily"]) {
  ensure(usdReadme.includes(expected), `ALFRED DTWEXBGS README: missing ${expected}`);
}
const usdCsv = readFileSync(new URL("DTWEXBGS-initial-development.csv", usdData), "utf8");
equal(createHash("sha256").update(usdCsv).digest("hex"), "65d821bbcf6159d24c4bd11c5fc8219079c16f9e18d5dad3b5cbcd4ce934e76b");
const usdRecords = parseBroadDollarInitialCsv(usdCsv);
ensure(usdRecords.every((r) => r.date >= "2019-02-04" && r.date < "2024-05-12" && r.vintageStart !== null && r.vintageStart < "2024-05-12" && r.availableAt !== null && r.availableAt <= developmentCut));
const { observations: rawUsdObservations, excluded: usdExcluded } = toObservations(usdRecords, "intermarket");
equal(usdExcluded.length, 0);
const usdObservations: Observation[] = rawUsdObservations.map((o) => ({ ...o, limitations: [...o.limitations, "Federal Reserve trade-weighted broad index; not ICE DXY", "2019 methodology and June 24 indexation change limit direct comparisons across regimes"] }));
const usdMissing = usdObservations.filter((o) => o.status === "missing");
ensure(usdMissing.every((o) => o.value === null));
ensure(usdObservations.every((o) => !("lean" in o) && o.availableAt >= o.observedAt));
const eventRecords = [CPIAUCSL, PAYEMS].map((meta) => {
  const readme = readFileSync(new URL(`${meta.id}-README.txt`, eventData), "utf8");
  for (const expected of [`Series ID: ${meta.id}`, "Output Format: Observations, Initial Release Only", "U.S. Bureau of Labor Statistics", "Monthly", "Seasonally Adjusted", meta.id === "CPIAUCSL" ? "Index 1982-1984=100" : "Thousands of Persons", meta.id === "CPIAUCSL" ? "Consumer Price Index" : "Employment Situation"]) {
    ensure(readme.includes(expected), `ALFRED ${meta.id} README: missing ${expected}`);
  }
  const csv = readFileSync(new URL(`${meta.id}-initial-development.csv`, eventData), "utf8");
  equal(createHash("sha256").update(csv).digest("hex"), meta.id === "CPIAUCSL" ? "38ee201bb7bf16724229da95da1e39aaee481200b3e5f530d872e1850da6d921" : "16a0fef4c2694e5ebdc5a0ef1a39b629fcd8e27a28bfc5b658f9e1de9dc5d836");
  const records = parseAlfredInitialCsv(csv, meta);
  ensure(records.length > 0 && records.every((r) => r.date >= "2009-01-01" && r.date < "2024-05-12" && r.vintageStart !== null && r.vintageStart < "2024-05-12" && r.availableAt !== null && r.availableAt <= developmentCut));
  return records;
});
const eventConverted = eventRecords.map((records) => toObservations(records));
ensure(eventConverted.every(({ observations: found, excluded }, i) => excluded.length === 0 && found.length === eventRecords[i].length && found.every((o) => !("lean" in o) && o.availableAt > o.observedAt && (o.status === "missing" ? o.value === null : o.value !== null))));
const eventObservations = eventConverted.flatMap(({ observations: found }) => found);
const fomc = december2019FomcStatement();
ensure(fomc.availableAt < developmentCut && !("lean" in fomc));
const cftcCsv = readFileSync(new URL("cmx-gold-dec2019-verified.csv", cftcData), "utf8");
equal(createHash("sha256").update(cftcCsv).digest("hex"), "ccd65c0349d6437626c4da489d6ee7ae5517c770dcde94f310499484f237462e");
const cftcRows = parseVerifiedCftcGoldCsv(cftcCsv);
equal(cftcRows.length, 5);
ensure(cftcRows.every((r) => r.reportDate >= "2019-12-03" && r.reportDate <= "2019-12-31" && r.releaseDate !== null && r.releaseDate < "2024-05-12"));
const { observations: cftcObservations, excluded: cftcExcluded } = cftcGoldObservations(cftcRows);
equal(cftcExcluded.length, 0);
equal(cftcObservations.length, 20);
ensure(cftcObservations.every((o) => o.availableAt <= developmentCut && o.observedAt < o.availableAt && !("lean" in o)));
const boundary = Date.parse("2020-01-01T12:00:00Z") / 1000;
const datedContext = createMarketContext(observations, { fundamental: ["DFII10"] });
const latestAt = (t: number) => datedContext.asOf(t).categories.fundamental.find((o) => o.name === "DFII10") as Observation;
equal(latestAt(boundary - 1).observedAt, Date.parse("2019-12-27T00:00:00Z") / 1000);
equal(latestAt(boundary).observedAt, Date.parse("2019-12-30T00:00:00Z") / 1000);

const raw = readVerifiedDevelopmentH1();
ensure(raw.rows.length > 500 && raw.rows.every((r) => r[0] < cut));
const rows = raw.rows.slice(-600);
const series: Series = {
  tf: "1H",
  candles: rows.map(([t, open, high, low, close]) => {
    const off = serverOffsetHours(t);
    return { time: t - off * 3600, open, high, low, close };
  }),
  spreadUsd: rows.map((r) => Math.round(r[6] * raw.meta.point * 100) / 100),
  offsetHours: rows.map((r) => serverOffsetHours(r[0])),
};
const steps = walkContext(series, cut, {
  stride: 1,
  window: 500,
  external: [...observations, ...usdObservations, ...eventObservations, fomc, ...cftcObservations],
  expected: { fundamental: ["DFII10", "CPIAUCSL", "PAYEMS", "FOMC-target-range"], sentiment: [...CFTC_GOLD_NAMES], intermarket: ["DTWEXBGS"] },
});
ensure(steps.length > 0 && steps.every((s) => s.now <= cut));
for (const { now, context } of steps) {
  for (const list of Object.values(context.categories)) {
    for (const o of list) {
      if ("availableAt" in o) ensure(o.availableAt <= now && o.observedAt <= o.availableAt, "future observation in replay");
    }
  }
}
const target = Date.parse("2019-12-31T19:00:00Z") / 1000;
const step = steps.find((s) => s.now === target);
ensure(step, "representative 2019 snapshot absent");
const realYield = step.context.categories.fundamental.find((o) => o.name === "DFII10") as Observation | undefined;
ensure(realYield && realYield.status === "available" && realYield.observedAt < realYield.availableAt && realYield.availableAt <= target);
equal(realYield.observedAt, Date.parse("2019-12-27T00:00:00Z") / 1000);
ensure(realYield.source.includes("Board of Governors") && realYield.limitations.includes("units: Percent"));
for (const name of ["CPIAUCSL", "PAYEMS", "FOMC-target-range"]) ensure(step.context.categories.fundamental.some((o) => o.name === name && o.status === "available"));
ensure(step.context.categories.sentiment.length === 4 && step.context.categories.sentiment.every((o) => o.status === "available" && "availableAt" in o && o.availableAt <= target && o.source.includes("CFTC")));
const broadUsd = step.context.categories.intermarket.find((o) => o.name === "DTWEXBGS") as Observation | undefined;
ensure(broadUsd && broadUsd.status === "available" && broadUsd.observedAt < broadUsd.availableAt && broadUsd.availableAt <= target);
ensure(broadUsd.source.includes("H.10") && broadUsd.limitations.some((l) => l.includes("not ICE DXY")));
equal(step.context.conflicts.length, 0);

console.log(JSON.stringify({
  observationRows: records.length,
  eligibleNumeric: observations.length - missing.length,
  explicitMissing: missing.length,
  usdObservationRows: usdRecords.length,
  usdEligibleNumeric: usdObservations.length - usdMissing.length,
  usdExplicitMissing: usdMissing.length,
  historicalEvents: eventRecords.map((rows, i) => ({ series: rows[0].series.id, rows: rows.length, eligibleNumeric: eventConverted[i].observations.filter((o) => o.status === "available").length, explicitMissing: eventConverted[i].observations.filter((o) => o.status === "missing").length, firstObservation: rows[0].date, lastObservation: rows[rows.length - 1].date })),
  policyEvents: 1,
  cftcAnnualGoldRows: 52,
  cftcVerifiedReports: cftcRows.length,
  cftcExcludedUnverifiedReports: 47,
  cftcEligibleObservations: cftcObservations.filter((o) => o.status === "available").length,
  usdFirstObservationDate: usdRecords[0].date,
  usdLastObservationDate: usdRecords[usdRecords.length - 1].date,
  firstObservationDate: records[0].date,
  lastObservationDate: records[records.length - 1].date,
  replaySteps: steps.length,
  representative: {
    asOf: new Date(target * 1000).toISOString(),
    technical: step.context.categories.technical.map((o) => ({ name: o.name, status: o.status, value: "value" in o ? o.value : null, source: "source" in o ? o.source : null })),
    name: realYield.name,
    status: realYield.status,
    value: realYield.value,
    observedDate: new Date(realYield.observedAt * 1000).toISOString().slice(0, 10),
    initialReleaseDate: records.find((r) => Date.parse(`${r.date}T00:00:00Z`) / 1000 === realYield.observedAt)?.vintageStart,
    availableAt: new Date(realYield.availableAt * 1000).toISOString(),
    source: realYield.source,
    broadUsd: {
      name: broadUsd.name,
      status: broadUsd.status,
      value: broadUsd.value,
      observedDate: new Date(broadUsd.observedAt * 1000).toISOString().slice(0, 10),
      initialReleaseDate: usdRecords.find((r) => Date.parse(`${r.date}T00:00:00Z`) / 1000 === broadUsd.observedAt)?.vintageStart,
      availableAt: new Date(broadUsd.availableAt * 1000).toISOString(),
      source: broadUsd.source,
      units: broadUsd.limitations.find((l) => l.startsWith("units: ")),
    },
    otherFundamental: step.context.categories.fundamental.filter((o) => o.name !== "DFII10").map((o) => ({ name: o.name, status: o.status, value: "value" in o ? o.value : null, observedDate: "observedAt" in o ? new Date(o.observedAt * 1000).toISOString().slice(0, 10) : null, availableAt: "availableAt" in o ? new Date(o.availableAt * 1000).toISOString() : null, source: "source" in o ? o.source : null })),
    sentiment: step.context.categories.sentiment.map((o) => ({ name: o.name, status: o.status, value: "value" in o ? o.value : null, reportDate: "observedAt" in o ? new Date(o.observedAt * 1000).toISOString().slice(0, 10) : null, availableAt: "availableAt" in o ? new Date(o.availableAt * 1000).toISOString() : null, source: "source" in o ? o.source : null })),
    intermarket: step.context.categories.intermarket.map((o) => ({ name: o.name, status: o.status })),
  },
}));
