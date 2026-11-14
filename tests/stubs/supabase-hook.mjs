// Registered by a test (module.register) before it imports app code: imports of
// lib/server/supabase-admin and lib/server/mt5 resolve to in-memory fakes instead.
import { fileURLToPath } from "node:url";

const FAKES = {
  "lib/server/supabase-admin": new URL("./supabase-admin-fake.mjs", import.meta.url).href,
  "lib/server/mt5": new URL("./mt5-fake.mjs", import.meta.url).href,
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
