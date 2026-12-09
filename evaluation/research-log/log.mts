// APPEND-ONLY research log for XAUUSD strategy ideas. Read README.md first.
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON evaluation/research-log/log.mts <command> [--flag value ...]
//   commands: register | result | note | status | verify
// Entries are one JSON object per line in LOG.jsonl, chained by sha256 (each entry hashes the previous hash plus its own canonical body).
// This module only ever APPENDS; there is no edit or delete function. A correction is a new `note` entry that points at the old seq.
// Tamper evidence, not tamper prevention: edits, deletions, reordering and mid-file insertions break the chain; truncating the tail is caught
// only against git (`verify` compares the file with the committed copy, which must be a prefix of it), so commit the log now and then.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const LOG_URL = new URL("./LOG.jsonl", import.meta.url);
const LOG_PATH = fileURLToPath(LOG_URL);
export const GENESIS = "0".repeat(64);
export type EntryType = "register" | "result" | "note" | "backfill" | "gate";
/** The coin-flip rule (user, 2026-12-09): a strategy that cannot beat random entries is DISCARDED for good and never traded. */
export const COIN_FLIP_ALPHA = 0.05;
export const COIN_FLIP_MIN_SIMS = 500;
export type GateOutcome = "PASS" | "DISCARD" | "INCONCLUSIVE";
/** p > 0.05 is final whatever the number of simulations; PASS needs p <= 0.05 AND at least 500 random versions; otherwise rerun with more. */
export const coinFlipOutcome = (nullP: number, sims: number): GateOutcome => (nullP > COIN_FLIP_ALPHA ? "DISCARD" : sims >= COIN_FLIP_MIN_SIMS ? "PASS" : "INCONCLUSIVE");
/** One-sided p of a strategy average against random-entry averages: (1 + #random >= strategy) / (N + 1). */
export const coinFlipP = (strategyAvgR: number, randomAvgRs: readonly number[]) => (1 + randomAvgRs.filter((x) => x >= strategyAvgR).length) / (randomAvgRs.length + 1);
export const OUTCOMES = ["negative", "inconclusive", "positive"] as const;
export type Outcome = (typeof OUTCOMES)[number];

export interface Entry { seq: number; at: string; type: EntryType; prev: string; hash: string; [k: string]: unknown }
type Body = Record<string, unknown>;

const sortKeys = (v: unknown): unknown => Array.isArray(v) ? v.map(sortKeys) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v as Body).sort().map((k) => [k, sortKeys((v as Body)[k])])) : v;
export const canonical = (v: unknown) => JSON.stringify(sortKeys(v));
export const hashOf = (prev: string, body: Body) => createHash("sha256").update(prev + "\n" + canonical(body)).digest("hex");
const pathOf = (p: URL | string) => (typeof p === "string" ? p : fileURLToPath(p));

export function parseLog(text: string): { entries: Entry[]; problems: string[] } {
  const entries: Entry[] = [], problems: string[] = [];
  const lines = text.split("\n");
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  lines.forEach((ln, i) => {
    try { entries.push(JSON.parse(ln) as Entry); } catch { problems.push(`line ${i + 1}: not valid JSON`); }
  });
  return { entries, problems };
}

export interface Verification { ok: boolean; count: number; head: string; problems: string[] }
/** Recomputes the whole chain. Any edited, deleted, inserted or reordered line shows up as a problem. */
export function verifyText(text: string): Verification {
  const { entries, problems } = parseLog(text);
  let prev = GENESIS, lastAt = "";
  entries.forEach((e, i) => {
    const { hash, ...body } = e;
    if (e.seq !== i + 1) problems.push(`entry ${i + 1}: seq is ${e.seq}, expected ${i + 1} (deleted, inserted or reordered line)`);
    if (e.prev !== prev) problems.push(`entry ${i + 1}: prev hash does not match the entry before it`);
    if (hashOf(e.prev, body) !== hash) problems.push(`entry ${i + 1}: content does not match its hash (edited)`);
    if (lastAt && e.at < lastAt) problems.push(`entry ${i + 1}: timestamp goes backwards`);
    lastAt = e.at; prev = hash;
  });
  return { ok: problems.length === 0, count: entries.length, head: prev, problems };
}
export const verify = (path: URL | string = LOG_URL): Verification => verifyText(existsSync(pathOf(path)) ? readFileSync(pathOf(path), "utf8") : "");

/** The committed copy of the log (git HEAD) must be a byte prefix of the file on disk; catches tail truncation. Returns null when git has no copy. */
export function checkAgainstGit(path: URL | string = LOG_URL): { checked: boolean; ok: boolean; detail: string } {
  const p = pathOf(path);
  try {
    const committed = execFileSync("git", ["show", `HEAD:./${p.split(/[\\/]/).pop()}`], { cwd: p.replace(/[\\/][^\\/]*$/, ""), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const now = readFileSync(p, "utf8");
    const ok = now.startsWith(committed);
    return { checked: true, ok, detail: ok ? `the committed copy (${committed.split("\n").length - 1} lines) is a prefix of the file` : "the file on disk does NOT start with the committed copy: something was changed or removed" };
  } catch {
    return { checked: false, ok: true, detail: "no committed copy in git yet (commit the log to anchor it)" };
  }
}

// ---------------------------------------------------------------- counting
export interface Summary {
  entries: number;
  registered: number;
  backfilled: number;
  /** Every XAUUSD variant ever registered or backfilled, plus any variants run beyond what a registration planned. */
  totalVariants: number;
  fromRegistrations: number;
  fromBackfill: number;
  overruns: number;
  unresolved: { id: string; title: string }[];
  positives: { id: string; title: string }[];
  /** Coin-flip gate state per subject (a discard is permanent). */
  gates: Record<string, GateOutcome>;
}
export type CoinFlipState = GateOutcome | "UNTESTED";
export function gateState(entries: readonly Entry[], subject: string): CoinFlipState {
  const g = entries.filter((e) => e.type === "gate" && e.subject === subject).map((e) => e.outcome as GateOutcome);
  if (!g.length) return "UNTESTED";
  return g.includes("DISCARD") ? "DISCARD" : g.includes("PASS") ? "PASS" : "INCONCLUSIVE";
}
/** The hard rule as code: only a strategy with a recorded coin-flip PASS and no DISCARD may go further. UNTESTED, INCONCLUSIVE and DISCARD all block. Necessary, never sufficient. */
export function mayTrade(entries: readonly Entry[], subject: string): { ok: boolean; state: CoinFlipState } {
  const state = gateState(entries, subject);
  return { ok: state === "PASS", state };
}
export function summarize(entries: readonly Entry[]): Summary {
  const regs = entries.filter((e) => e.type === "register");
  const fromRegistrations = regs.reduce((s, e) => s + (e.variants as number), 0);
  const fromBackfill = entries.filter((e) => e.type === "backfill").reduce((s, e) => s + (e.variants as number), 0);
  let overruns = 0;
  const unresolved: Summary["unresolved"] = [], positives: Summary["positives"] = [];
  for (const r of regs) {
    const res = entries.filter((e) => e.type === "result" && e.registerId === r.id);
    if (!res.length) unresolved.push({ id: r.id as string, title: r.title as string });
    overruns += Math.max(0, res.reduce((s, e) => s + (e.variantsRun as number), 0) - (r.variants as number));
    if (res.some((e) => e.outcome === "positive")) positives.push({ id: r.id as string, title: r.title as string });
  }
  const gates: Record<string, GateOutcome> = {};
  for (const e of entries) if (e.type === "gate") gates[e.subject as string] = gateState(entries, e.subject as string) as GateOutcome;
  return { gates, entries: entries.length, registered: regs.length, backfilled: entries.filter((e) => e.type === "backfill").length, totalVariants: fromRegistrations + fromBackfill + overruns, fromRegistrations, fromBackfill, overruns, unresolved, positives };
}

/** What a "successful" result is worth once the number of tries is counted. N is the honest upper bound: correlated variants make the effective N smaller. */
export function multipleTesting(n: number) {
  const k = Math.max(1, n);
  return { variants: k, chanceAtLeastOneFalsePass: 1 - 0.95 ** k, bonferroniAlpha: 0.05 / k };
}
export function reminderText(n: number): string {
  const m = multipleTesting(n);
  return `REMINDER: ${m.variants} XAUUSD variant(s) have been tried in total. If every one had no edge at all, the chance that at least one still looks significant at p<=0.05 is ${(100 * m.chanceAtLeastOneFalsePass).toFixed(1)}%; a Bonferroni-corrected bar for one of them would be p<=${m.bonferroniAlpha.toFixed(4)}. A winner among ${m.variants} tries is not the same as a winner among one.`;
}

// ---------------------------------------------------------------- appending (the only write path)
const need = (b: Body, k: string, min = 1) => { const v = b[k]; if (typeof v !== "string" || v.trim().length < min) throw new Error(`missing or too short: ${k}`); };
const needInt = (b: Body, k: string, min: number) => { const v = b[k]; if (!Number.isInteger(v) || (v as number) < min) throw new Error(`${k} must be an integer >= ${min}`); };
const isoDay = /^\d{4}-\d{2}-\d{2}$/;

export function append(type: EntryType, fields: Body, path: URL | string = LOG_URL, now: Date = new Date()): Entry {
  const p = pathOf(path);
  const text = existsSync(p) ? readFileSync(p, "utf8") : "";
  const v = verifyText(text);
  if (!v.ok) throw new Error(`refusing to append: the log chain is broken (${v.problems[0]})`);
  const { entries } = parseLog(text);
  for (const k of ["seq", "at", "type", "prev", "hash", "id", "retrospective", "reminder"]) if (k in fields) throw new Error(`reserved field: ${k} is set by the tool (the clock and ids cannot be supplied)`);
  const body: Body = { ...fields };
  if (type === "register") {
    need(body, "title", 3); need(body, "rules", 30); need(body, "criterion", 10); need(body, "dataFrom"); need(body, "dataTo");
    if (!isoDay.test(body.dataFrom as string) || !isoDay.test(body.dataTo as string)) throw new Error("dataFrom and dataTo must be YYYY-MM-DD");
    needInt(body, "variants", 1);
    body.symbol = (body.symbol as string | undefined) ?? "XAUUSD";
    body.id = `R${String(entries.filter((e) => e.type === "register").length + 1).padStart(3, "0")}`;
  } else if (type === "result") {
    need(body, "registerId"); need(body, "summary", 10); needInt(body, "variantsRun", 1);
    if (!entries.some((e) => e.type === "register" && e.id === body.registerId)) throw new Error(`no registration ${String(body.registerId)}: register the rules BEFORE testing`);
    if (!OUTCOMES.includes(body.outcome as Outcome)) throw new Error(`outcome must be one of ${OUTCOMES.join(", ")}`);
  } else if (type === "gate") {
    if ("outcome" in fields) throw new Error("reserved field: outcome is computed by the tool from p and the number of simulations");
    need(body, "subject", 2); need(body, "source", 3);
    if (!["live", "retrospective-from-report"].includes(body.basis as string)) throw new Error("basis must be live or retrospective-from-report");
    for (const k of ["nullP", "strategyAvgR", "nullMeanR"]) if (typeof body[k] !== "number" || !Number.isFinite(body[k] as number)) throw new Error(`${k} must be a number`);
    if ((body.nullP as number) < 0 || (body.nullP as number) > 1) throw new Error("nullP must be within 0..1");
    needInt(body, "sims", 1);
    if (gateState(entries, body.subject as string) === "DISCARD") throw new Error(`${String(body.subject)} was discarded: a discarded strategy stays discarded and is never traded; a changed rule is a NEW registration (and counts as a new variant)`);
    body.outcome = coinFlipOutcome(body.nullP as number, body.sims as number);
  } else if (type === "note") {
    need(body, "text", 5);
  } else {
    need(body, "title", 3); need(body, "source", 3); need(body, "text", 10); needInt(body, "variants", 0);
    body.retrospective = true;
  }
  const seq = entries.length + 1;
  const base: Body = { seq, at: now.toISOString(), type, prev: v.head, ...body };
  if ((type === "result" && body.outcome === "positive") || (type === "gate" && body.outcome === "PASS")) {
    const total = summarize([...entries, { ...base, hash: "" } as Entry]).totalVariants;
    base.reminder = { totalVariantsAtThisPoint: total, ...multipleTesting(total) };
  }
  const entry = { ...base, hash: hashOf(v.head, base) } as Entry;
  appendFileSync(p, JSON.stringify(entry) + "\n", { flag: "a" });
  return entry;
}

// ---------------------------------------------------------------- CLI
function flags(argv: string[]): Body {
  const o: Body = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) throw new Error(`unexpected argument ${argv[i]}`);
    const k = argv[i].slice(2).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) throw new Error(`--${argv[i].slice(2)} needs a value`);
    o[k] = ["variants", "variantsRun", "nullP", "sims", "strategyAvgR", "nullMeanR"].includes(k) ? Number(next) : next;
    i++;
  }
  return o;
}

export function status(path: URL | string = LOG_URL): string {
  const v = verify(path);
  const git = checkAgainstGit(path);
  const { entries } = parseLog(existsSync(pathOf(path)) ? readFileSync(pathOf(path), "utf8") : "");
  const s = summarize(entries);
  const lines = [
    `chain: ${v.ok ? "OK" : "BROKEN"} (${v.count} entries, head ${v.head.slice(0, 12)})${v.ok ? "" : "\n  " + v.problems.join("\n  ")}`,
    `git:   ${git.detail}`,
    `registrations ${s.registered}, retrospective backfill entries ${s.backfilled}`,
    `XAUUSD variants tried: ${s.totalVariants} (registered ${s.fromRegistrations} + backfilled lower bound ${s.fromBackfill} + run beyond plan ${s.overruns})`,
  ];
  if (s.unresolved.length) lines.push(`registered but no result recorded (still counted): ${s.unresolved.map((u) => `${u.id} ${u.title}`).join("; ")}`);
  if (s.positives.length) lines.push(`recorded as positive: ${s.positives.map((u) => `${u.id} ${u.title}`).join("; ")}`);
  const by = (o: GateOutcome) => Object.entries(s.gates).filter(([, v]) => v === o).map(([k]) => k);
  lines.push(`coin-flip gate (p<=${COIN_FLIP_ALPHA} against >=${COIN_FLIP_MIN_SIMS} random-entry versions): discarded ${by("DISCARD").length}, passed ${by("PASS").length}, inconclusive ${by("INCONCLUSIVE").length}`);
  if (by("PASS").length) lines.push(`  passed the coin flip (necessary, NOT sufficient): ${by("PASS").join("; ")}`);
  lines.push(reminderText(s.totalVariants));
  return lines.join("\n");
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url).replace(/\\/g, "/").toLowerCase() === process.argv[1].replace(/\\/g, "/").toLowerCase();
if (isMain) {
  const [cmd, ...rest] = process.argv.slice(2);
  try {
    if (cmd === "status") console.log(status());
    else if (cmd === "verify") { const v = verify(); const g = checkAgainstGit(); console.log(`${v.ok ? "OK" : "BROKEN"}: ${v.count} entries, head ${v.head}\n${v.problems.join("\n")}\ngit: ${g.detail}`); process.exitCode = v.ok && g.ok ? 0 : 1; }
    else if (cmd === "may-trade") {
      const f = flags(rest); const r = mayTrade(parseLog(readFileSync(LOG_PATH, "utf8")).entries, String(f.subject));
      console.log(`${String(f.subject)}: coin-flip state ${r.state} -> ${r.ok ? "not blocked by the coin-flip rule (other gates still apply)" : "MUST NOT BE TRADED"}`); process.exitCode = r.ok ? 0 : 1;
    }
    else if (cmd === "register" || cmd === "result" || cmd === "note" || cmd === "backfill" || cmd === "gate") {
      const e = append(cmd, flags(rest));
      console.log(`appended #${e.seq} ${cmd}${e.id ? " " + String(e.id) : ""} at ${e.at}, hash ${e.hash.slice(0, 12)}`);
      if (cmd === "gate") console.log(`coin-flip gate for ${String(e.subject)}: ${String(e.outcome)} (p ${String(e.nullP)}, ${String(e.sims)} random versions)${e.outcome === "DISCARD" ? " -> DISCARDED FOR GOOD, never to be traded" : e.outcome === "PASS" ? " -> passing this is necessary, not sufficient" : " -> rerun with at least 500 random versions"}`);
      if (e.reminder) console.log(reminderText((e.reminder as { totalVariantsAtThisPoint: number }).totalVariantsAtThisPoint));
      else if (cmd === "register") console.log(status().split("\n").filter((l) => l.startsWith("XAUUSD variants") || l.startsWith("REMINDER")).join("\n"));
    } else { console.error("usage: log.mts register|result|note|backfill|gate|may-trade|status|verify [--flag value ...]  (see README.md)"); process.exitCode = 2; }
  } catch (err) { console.error(`error: ${(err as Error).message}`); process.exitCode = 1; }
}
