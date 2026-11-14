// Test-only module resolution, so app code runs under plain Node (type stripping, no bundler):
//   "@/x"                 -> <repo>/x(.ts|.tsx)
//   extensionless "./x"   -> ./x.ts
//   "server-only"         -> empty module
//   "next/server"         -> tests/stubs/next-server.mjs (`after` runs nothing outside a request)
//   STUB_SUPABASE_ADMIN   -> swaps lib/server/supabase-admin for a fake (path in the env var)
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/\\/g, "/");
const STUBS = { "lib/server/supabase-admin": process.env.STUB_SUPABASE_ADMIN };
const NEXT_SERVER = new URL("./stubs/next-server.mjs", import.meta.url).href;

const stubFor = (absNoExt) => {
  for (const [rel, file] of Object.entries(STUBS)) if (file && absNoExt === ROOT + rel) return pathToFileURL(file).href;
  return null;
};

export async function resolve(specifier, context, next) {
  if (specifier === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
  if (specifier === "next/server") return { url: NEXT_SERVER, shortCircuit: true };
  if (specifier.startsWith("@/")) {
    const stub = stubFor(ROOT + specifier.slice(2));
    if (stub) return { url: stub, shortCircuit: true };
    for (const ext of [".ts", ".tsx", ""]) {
      const f = ROOT + specifier.slice(2) + ext;
      if (existsSync(f)) return { url: pathToFileURL(f).href, shortCircuit: true };
    }
  }
  if (specifier.startsWith(".") && context.parentURL) {
    const target = new URL(specifier, context.parentURL);
    const abs = fileURLToPath(target).replace(/\\/g, "/").replace(/\.ts$/, "");
    const stub = stubFor(abs);
    if (stub) return { url: stub, shortCircuit: true };
    // Keep any ?query: tests import a module fresh with "./x.ts?case=n".
    if (!/\.[cm]?[jt]sx?$/.test(target.pathname) && existsSync(abs + ".ts")) {
      return { url: pathToFileURL(abs + ".ts").href + target.search, shortCircuit: true };
    }
  }
  // next has no exports map: "next/headers" is next/headers.js on disk.
  if (/^next\/[a-z-]+$/.test(specifier)) return next(`${specifier}.js`, context);
  return next(specifier, context);
}
