// Entry point: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs pa_monitor/run.mts [--dry]
// Reads .env (repo root) and pa_monitor/.env. Never prints a secret. Monitor only: no order is ever sent.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runMonitor } from "./runner.mts";
import { createTelegram } from "./telegram.mts";

function loadEnvFile(path: string): void {
  if (!existsSync(path)) return;
  for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(raw);
    if (!m || raw.trimStart().startsWith("#")) continue;
    const v = m[2].replace(/^(['"])(.*)\1$/, "$2");
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}

const here = (rel: string) => fileURLToPath(new URL(rel, import.meta.url));
loadEnvFile(here("./.env"));
loadEnvFile(here("../.env"));
loadEnvFile(here("../.env.local"));

const env = (k: string) => (process.env[k] ?? "").trim();
const token = env("BRIDGE_TOKEN") || env("MT5_BRIDGE_SECRET") || env("MT5_BRIDGE_TOKEN");
if (token.length < 16) {
  console.error("BRIDGE_TOKEN (or MT5_BRIDGE_SECRET) is missing or shorter than 16 characters: it is the bridge's shared secret (see mt5_bridge/.env.example).");
  process.exit(1);
}
const dry = process.argv.includes("--dry");
const ctl = new AbortController();
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => ctl.abort());

await runMonitor({
  feed: { baseUrl: env("MT5_BRIDGE_URL") || "http://127.0.0.1:8000", token },
  // --dry has its own ledger file: a dry run must never write into (or be deduped by) the real Forward Ledger
  ledgerPath: dry ? here("./data/ledger.dry.json") : env("PA_LEDGER_PATH") || here("./data/ledger.json"),
  telegram: dry ? { configured: false, send: async () => ({ ok: false, reason: "--dry" }) } : createTelegram(env("TELEGRAM_BOT_TOKEN"), env("TELEGRAM_CHAT_ID")),
  lang: env("PA_LANG") === "en" ? "en" : "mn",
  symbol: env("MT5_SYMBOL") || undefined,
  signal: ctl.signal,
});
