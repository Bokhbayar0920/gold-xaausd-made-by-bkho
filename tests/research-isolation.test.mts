// Phase 01: the offline research environment (research/) must stay completely separate from production
// signal generation, Premium alerts and real-money execution. These tests make that structural, not a promise:
//   - only the historical server route may import research/, and never into a client module;
//   - research imports only pure signal code (no server, database, alert, network or order code), transitively;
//   - research writes only to research/reports and has no network, process or order capability;
//   - the one constant it copies from server code (how many bars the live feed loads) is checked against the source.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(p, "utf8");

function walk(dir: string, accept: (f: string) => boolean, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (["node_modules", ".next", ".git", "data"].includes(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, accept, out);
    else if (accept(p)) out.push(p);
  }
  return out;
}

/** Source without comments, so a capability check looks at code, not at a sentence that names the thing it avoids. */
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

/** Every module specifier a file imports or re-exports (static and dynamic). */
const importsOf = (src: string) => [...src.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]);

const researchFiles = walk(join(ROOT, "research"), (f) => /\.(mts|ts|tsx|js|mjs)$/.test(f));

describe("research is isolated from production", () => {
  it("only the historical server route imports research/", () => {
    const shipped = ["app", "lib", "components", "hooks", "relay", "supabase", "scripts"].flatMap((d) => walk(join(ROOT, d), (f) => /\.(ts|tsx|js|mjs|mts)$/.test(f)));
    for (const f of ["proxy.ts", "next.config.ts", "next.config.mjs"]) if (existsSync(join(ROOT, f))) shipped.push(join(ROOT, f));
    assert.ok(shipped.length > 50, "scanned the app");
    const offenders = shipped.filter((f) => importsOf(read(f)).some((s) => /^(?:@\/research\/|(?:\.\.\/)+research\/|research\/)/.test(s)));
    assert.deepEqual(offenders.map((f) => relative(ROOT, f).replace(/\\/g, "/")), ["app/api/research/historical/route.ts"]);
    assert.doesNotMatch(read(join(ROOT, "app/api/research/historical/route.ts")), /["']use client["']/);
  });

  it("research imports only node:fs/url, itself, and a short allowlist of pure signal modules", () => {
    const ALLOWED_PRODUCTION = new Set([
      "lib/candles.ts",
      "lib/types.ts",
      "lib/signal/setups/engine.ts",
      "lib/signal/setups/range-engine.ts",
    ]);
    assert.ok(researchFiles.some((f) => f.endsWith("audits.mts")), "research sources exist");
    for (const f of researchFiles) {
      for (const spec of importsOf(read(f))) {
        if (spec.startsWith("node:")) {
          assert.ok(["node:fs", "node:url", "node:path", "node:crypto"].includes(spec), `${relative(ROOT, f)} imports ${spec}`);
        } else if (spec.startsWith(".")) {
          const target = relative(ROOT, resolve(dirname(f), spec)).replace(/\\/g, "/");
          if (target.startsWith("research/")) continue;
          assert.ok(ALLOWED_PRODUCTION.has(target), `${relative(ROOT, f)} imports ${target}, which is not on the pure-signal allowlist`);
        } else assert.fail(`${relative(ROOT, f)} imports the package "${spec}"`);
      }
    }
  });

  it("the allowed production modules are themselves free of server, database, alert and network code", () => {
    const seen = new Set<string>();
    const queue = ["lib/candles.ts", "lib/types.ts", "lib/signal/setups/engine.ts", "lib/signal/setups/range-engine.ts"];
    while (queue.length) {
      const rel = queue.pop()!;
      if (seen.has(rel)) continue;
      seen.add(rel);
      const abs = ["", ".ts", ".tsx"].map((e) => join(ROOT, rel + e)).find((p) => existsSync(p) && statSync(p).isFile());
      assert.ok(abs, `cannot resolve ${rel}`);
      const src = read(abs!);
      assert.doesNotMatch(src, /\bfetch\s*\(|process\.env|supabase|firebase|telegram|XMLHttpRequest|"server-only"/i, `${rel} touches network, env or a service`);
      for (const spec of importsOf(src)) {
        assert.ok(spec.startsWith("."), `${rel} imports the package "${spec}"`);
        const next: string = relative(ROOT, resolve(dirname(abs!), spec)).replace(/\\/g, "/");
        assert.ok(!/^lib\/(server|alerts|alert-dispatch)/.test(next), `${rel} reaches ${next}`);
        queue.push(next.replace(/\.(ts|tsx)$/, ""));
      }
    }
    assert.ok(seen.size >= 8, `walked ${seen.size} modules`);
  });

  it("research has no network, process, order or credential capability and writes only under research/reports", () => {
    for (const f of researchFiles.filter((p) => !p.includes(`${"tools"}`))) {
      const src = code(read(f));
      const rel = relative(ROOT, f);
      assert.doesNotMatch(src, /\bfetch\s*\(|child_process|node:http|node:https|node:net|process\.env|WebSocket|XMLHttpRequest/, `${rel} has a network/process capability`);
      assert.doesNotMatch(src, /order_send|OrderSend|supabase|firebase|telegram|BRIDGE_TOKEN|MT5_BRIDGE/i, `${rel} references execution, alerting or credentials`);
      for (const line of src.split("\n").filter((l) => !/^\s*import\b/.test(l) && /writeFileSync|appendFileSync|mkdirSync|rmSync|unlinkSync|renameSync/.test(l)))
        assert.match(line, /REPORTS/, `${rel}: a write outside the REPORTS directory: ${line.trim()}`);
    }
  });

  it("the MT5 fetch tool is read-only: no order, position or account-modifying call", () => {
    const tool = read(join(ROOT, "research/tools/fetch_mt5_history.py"));
    assert.doesNotMatch(tool, /order_send|order_check|positions_|orders_|history_orders|history_deals|login\s*\(|\.login\b|password/i);
    assert.match(tool, /copy_rates_from\b/);
    assert.match(tool, /copy_ticks_range/);
    // the only account call is the server NAME
    assert.ok(/account\.server/.test(tool) && !/account\.(balance|equity|login|profit|margin)/.test(tool));
  });

  it("the raw data and generated outputs are git-ignored, the reports are not", () => {
    const ignore = read(join(ROOT, ".gitignore"));
    assert.match(ignore, /^research\/data\/$/m);
    assert.doesNotMatch(ignore, /^research\/reports/m);
  });

  it("PRODUCTION_BARS in research/src/feed.mts equals MT5_BARS in lib/server/mt5.ts", () => {
    const grab = (src: string, re: RegExp) => Object.fromEntries([...(re.exec(src)?.[1] ?? "").matchAll(/"?(\w+)"?\s*:\s*(\d+)/g)].map((m) => [m[1], Number(m[2])]));
    const server = grab(read(join(ROOT, "lib/server/mt5.ts")), /export const MT5_BARS[^=]*=\s*\{([^}]*)\}/);
    const copy = grab(read(join(ROOT, "research/src/feed.mts")), /export const PRODUCTION_BARS[^=]*=\s*\{([^}]*)\}/);
    assert.equal(Object.keys(server).length, 8);
    assert.deepEqual(copy, server);
    const max = Number(/const MAX_SPREAD = (\d+)/.exec(read(join(ROOT, "lib/server/mt5.ts")))?.[1]);
    assert.equal(Number(/export const MAX_SPREAD = (\d+)/.exec(read(join(ROOT, "research/src/feed.mts")))?.[1]), max);
  });
});
