import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { COIN_FLIP_MIN_SIMS, GENESIS, append, coinFlipOutcome, coinFlipP, gateState, hashOf, mayTrade, multipleTesting, parseLog, reminderText, summarize, verify, verifyText } from "../evaluation/research-log/log.mts";

const fresh = () => join(mkdtempSync(join(tmpdir(), "rlog-")), "LOG.jsonl");
const reg = (variants = 3, title = "idea one") => ({ title, rules: "Buy when RSI(14) crosses 30 from below on H1, stop 2 ATR, flat at 22:45.", criterion: "net R > 0 with the CI lower bound above 0", dataFrom: "2010-01-01", dataTo: "2020-12-31", variants });
const res = (registerId: string, outcome: string, variantsRun = 3) => ({ registerId, outcome, variantsRun, summary: "net R -0.04, CI includes 0" });
const T = (n: number) => new Date(Date.UTC(2026, 11, 9, 10, n));

function seeded() {
  const p = fresh();
  append("register", reg(3, "idea one"), p, T(1));
  append("result", res("R001", "negative"), p, T(2));
  append("register", reg(2, "idea two"), p, T(3));
  return p;
}

describe("research log: chain", () => {
  it("an empty log is valid and a normal sequence verifies", () => {
    assert.equal(verify(fresh()).ok, true);
    const p = seeded();
    const v = verify(p);
    assert.equal(v.ok, true);
    assert.equal(v.count, 3);
  });
  it("editing the text of an entry is detected", () => {
    const p = seeded();
    writeFileSync(p, readFileSync(p, "utf8").replace("RSI(14) crosses 30", "RSI(14) crosses 35"));
    const v = verify(p);
    assert.equal(v.ok, false);
    assert.match(v.problems.join(" "), /edited/);
  });
  it("deleting a middle entry is detected", () => {
    const p = seeded();
    const lines = readFileSync(p, "utf8").trimEnd().split("\n");
    writeFileSync(p, [lines[0], lines[2]].join("\n") + "\n");
    assert.equal(verify(p).ok, false);
  });
  it("reordering entries is detected", () => {
    const p = seeded();
    const lines = readFileSync(p, "utf8").trimEnd().split("\n");
    writeFileSync(p, [lines[1], lines[0], lines[2]].join("\n") + "\n");
    assert.equal(verify(p).ok, false);
  });
  it("rewriting an entry AND its hash still breaks the next entry's link", () => {
    const p = seeded();
    const text = readFileSync(p, "utf8");
    const { entries } = parseLog(text);
    const { hash: _old, ...body } = { ...entries[0], title: "idea one (changed)" } as Record<string, unknown>;
    // recompute the first entry's hash correctly, but leave the later entries alone
    const forged = { ...body, hash: hashOf(GENESIS, body) };
    const v = verifyText([JSON.stringify(forged), ...text.trimEnd().split("\n").slice(1)].join("\n") + "\n");
    assert.equal(v.ok, false);
    assert.match(v.problems.join(" "), /entry 2: prev hash/);
  });
  it("refuses to append to a broken chain", () => {
    const p = seeded();
    writeFileSync(p, readFileSync(p, "utf8").replace("idea two", "idea 2"));
    assert.throws(() => append("note", { text: "after tamper" }, p, T(9)), /chain is broken/);
  });
  it("a truncated tail still verifies on its own (that is what the git check is for), but the count drops", () => {
    const p = seeded();
    const lines = readFileSync(p, "utf8").trimEnd().split("\n");
    writeFileSync(p, lines.slice(0, 2).join("\n") + "\n");
    const v = verify(p);
    assert.equal(v.ok, true);
    assert.equal(v.count, 2);
  });
  it("appending never rewrites earlier bytes", () => {
    const p = seeded();
    const before = readFileSync(p, "utf8");
    append("note", { text: "a correction points at seq 1" }, p, T(20));
    assert.ok(readFileSync(p, "utf8").startsWith(before));
  });
});

describe("research log: pre-registration rules", () => {
  it("register needs rules, a success criterion, data dates and a variant count", () => {
    const p = fresh();
    assert.throws(() => append("register", { ...reg(), rules: "short" }, p), /rules/);
    assert.throws(() => append("register", { ...reg(), criterion: "" }, p), /criterion/);
    assert.throws(() => append("register", { ...reg(), dataFrom: "2010" }, p), /YYYY-MM-DD/);
    assert.throws(() => append("register", { ...reg(), variants: 0 }, p), /variants/);
    assert.throws(() => append("register", { ...reg(), variants: 1.5 }, p), /variants/);
    assert.equal(verify(p).count, 0, "a refused entry leaves no trace");
  });
  it("a result for rules that were never registered is refused", () => {
    const p = fresh();
    assert.throws(() => append("result", res("R001", "negative"), p), /register the rules BEFORE testing/);
  });
  it("ids are assigned in order and the clock is the tool's, not the caller's", () => {
    const p = seeded();
    const { entries } = parseLog(readFileSync(p, "utf8"));
    assert.deepEqual(entries.filter((e) => e.type === "register").map((e) => e.id), ["R001", "R002"]);
    assert.ok(entries.every((e, i) => i === 0 || e.at >= entries[i - 1].at));
    assert.throws(() => append("register", { ...reg(), at: "2000-01-01T00:00:00Z" }, p), /reserved field: at/);
    assert.throws(() => append("register", { ...reg(), id: "R999" }, p), /reserved field: id/);
  });
  it("outcome must be one of the allowed words", () => {
    const p = seeded();
    assert.throws(() => append("result", res("R002", "great"), p), /outcome/);
  });
});

describe("research log: counting and the reminder", () => {
  it("counts planned variants at registration, even with no result", () => {
    const p = seeded();
    const s = summarize(parseLog(readFileSync(p, "utf8")).entries);
    assert.equal(s.totalVariants, 5);
    assert.deepEqual(s.unresolved.map((u) => u.id), ["R002"]);
  });
  it("variants run beyond the plan are added, a re-run of the same rules too", () => {
    const p = seeded();
    append("result", res("R002", "negative", 5), p, T(30)); // planned 2, ran 5 -> +3
    append("result", res("R001", "negative", 2), p, T(31)); // R001 planned 3, already ran 3, now 2 more -> +2
    const s = summarize(parseLog(readFileSync(p, "utf8")).entries);
    assert.equal(s.overruns, 5);
    assert.equal(s.totalVariants, 10);
  });
  it("backfill adds its lower-bound count and is marked retrospective", () => {
    const p = seeded();
    append("backfill", { title: "earlier study", source: "reports/x.json", text: "counted from the report, a lower bound", variants: 20 }, p, T(40));
    const { entries } = parseLog(readFileSync(p, "utf8"));
    assert.equal(entries[entries.length - 1].retrospective, true);
    assert.equal(summarize(entries).totalVariants, 25);
  });
  it("a positive result stores the total number of variants tried and the false-pass odds", () => {
    const p = seeded();
    append("backfill", { title: "earlier study", source: "reports/x.json", text: "counted from the report, a lower bound", variants: 15 }, p, T(40));
    const e = append("result", res("R002", "positive", 2), p, T(41));
    const r = e.reminder as { totalVariantsAtThisPoint: number; chanceAtLeastOneFalsePass: number; bonferroniAlpha: number };
    assert.equal(r.totalVariantsAtThisPoint, 20);
    assert.ok(Math.abs(r.chanceAtLeastOneFalsePass - (1 - 0.95 ** 20)) < 1e-12);
    assert.ok(Math.abs(r.bonferroniAlpha - 0.05 / 20) < 1e-12);
    assert.equal(verify(p).ok, true);
  });
  it("a negative result carries no reminder, the formulas are right and the text names the count", () => {
    const p = seeded();
    assert.equal(append("result", res("R002", "negative", 2), p, T(42)).reminder, undefined);
    const m = multipleTesting(74);
    assert.ok(m.chanceAtLeastOneFalsePass > 0.97);
    assert.match(reminderText(74), /74 XAUUSD variant/);
  });
});

describe("research log: the coin-flip rule", () => {
  const g = (subject: string, nullP: number, sims = 500) => ({ subject, nullP, sims, strategyAvgR: 0.01, nullMeanR: -0.03, source: "test report", basis: "live" });
  const entriesOf = (p: string) => parseLog(readFileSync(p, "utf8")).entries;
  it("p is the one-sided share of random versions at least as good, +1 on both sides", () => {
    assert.equal(coinFlipP(0.1, [0.2, 0.3, -0.1, 0.0]), (1 + 2) / 5);
    assert.equal(coinFlipP(1, [0, 0, 0, 0]), 1 / 5);
  });
  it("p above 0.05 discards at any simulation count; a pass needs p <= 0.05 and 500 sims", () => {
    assert.equal(coinFlipOutcome(0.06, 200), "DISCARD");
    assert.equal(coinFlipOutcome(0.0599, 500), "DISCARD");
    assert.equal(coinFlipOutcome(0.05, 500), "PASS");
    assert.equal(coinFlipOutcome(0.01, COIN_FLIP_MIN_SIMS - 1), "INCONCLUSIVE");
  });
  it("the outcome is computed by the tool and cannot be supplied", () => {
    const p = fresh();
    assert.throws(() => append("gate", { ...g("S1", 0.4), outcome: "PASS" }, p), /reserved field: outcome/);
    const e = append("gate", g("S1", 0.4), p, T(1));
    assert.equal(e.outcome, "DISCARD");
  });
  it("a discarded strategy can never be re-gated, re-passed or traded", () => {
    const p = fresh();
    append("gate", g("S1", 0.4), p, T(1));
    assert.throws(() => append("gate", g("S1", 0.001), p, T(2)), /stays discarded/);
    assert.equal(mayTrade(entriesOf(p), "S1").ok, false);
    assert.equal(gateState(entriesOf(p), "S1"), "DISCARD");
  });
  it("untested and inconclusive strategies are blocked too; only a PASS is not blocked", () => {
    const p = fresh();
    append("gate", g("SA", 0.01, 500), p, T(1));
    append("gate", g("SB", 0.01, 200), p, T(2));
    const es = entriesOf(p);
    assert.deepEqual([mayTrade(es, "SA").ok, mayTrade(es, "SB").ok, mayTrade(es, "SC").ok], [true, false, false]);
    assert.equal(mayTrade(es, "SC").state, "UNTESTED");
  });
  it("a later discard overrides an earlier pass, and a pass stores the variant-count reminder", () => {
    const p = seeded();
    const pass = append("gate", g("R002", 0.01), p, T(10));
    assert.ok(pass.reminder);
    append("gate", g("R002", 0.2), p, T(11));
    assert.equal(mayTrade(entriesOf(p), "R002").ok, false);
    assert.equal(summarize(entriesOf(p)).gates.R002, "DISCARD");
  });
  it("needs real numbers, a basis and a source", () => {
    const p = fresh();
    assert.throws(() => append("gate", { ...g("S1", 0.4), nullP: 1.5 }, p), /nullP/);
    assert.throws(() => append("gate", { ...g("S1", 0.4), basis: "trust me" }, p), /basis/);
    assert.throws(() => append("gate", { ...g("S1", 0.4), sims: 0 }, p), /sims/);
    assert.equal(verify(p).count, 0);
  });
});
