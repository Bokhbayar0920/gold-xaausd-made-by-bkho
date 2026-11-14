// Registered by tests/security.test.mts before it imports app code: the database, the MT5 bridge,
// the signal computation and the alert sender become in-memory fakes, so every route can be
// exercised offline with known data.
import { fileURLToPath } from "node:url";

const FAKES = {
  "lib/server/supabase-admin": new URL("./supabase-admin-fake.mjs", import.meta.url).href,
  "lib/server/mt5": new URL("./mt5-fake.mjs", import.meta.url).href,
  "lib/server/signal-service": new URL("./signal-service-fake.mjs", import.meta.url).href,
  "lib/server/alert-dispatch": new URL("./alert-dispatch-fake.mjs", import.meta.url).href,
};

export async function resolve(specifier, context, next) {
  for (const [rel, fake] of Object.entries(FAKES)) {
    const hit =
      specifier === `@/${rel}` ||
      (specifier.startsWith(".") &&
        context.parentURL &&
        fileURLToPath(new URL(specifier, context.parentURL)).replace(/\\/g, "/").replace(/\.ts$/, "").endsWith(`/${rel}`));
    if (hit) return { url: fake, shortCircuit: true };
  }
  return next(specifier, context);
}
