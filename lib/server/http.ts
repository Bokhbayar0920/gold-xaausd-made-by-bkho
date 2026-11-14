/**
 * Shared HTTP pieces for API routes. Server-only.
 *
 * NO_STORE: every response that depends on who is asking (the signal and track record by tier,
 * accounts, alerts, saved trades, admin) carries these headers, so no browser, proxy or CDN
 * (Vercel's edge included) can keep a copy and hand a Premium payload to someone else:
 *   - Cache-Control for browsers and generic proxies;
 *   - CDN-Cache-Control and Vercel-CDN-Cache-Control for Vercel's edge, which reads them first;
 *   - Vary on the credentials, in case anything caches regardless.
 *
 * readJson: request bodies are read with a byte cap before parsing, so a huge body can't tie up
 * the function; anything malformed is simply null (the route answers 400 itself).
 */
import "server-only";

export const NO_STORE_VALUE = "private, no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0";

export const NO_STORE: Readonly<Record<string, string>> = Object.freeze({
  "Cache-Control": NO_STORE_VALUE,
  "CDN-Cache-Control": "no-store",
  "Vercel-CDN-Cache-Control": "no-store",
  Pragma: "no-cache",
  Expires: "0",
  Vary: "Authorization, Cookie",
});

/** NO_STORE with extra request headers in Vary (e.g. the sizing headers /api/signal reads). */
export const noStoreVarying = (...extra: string[]): Record<string, string> => ({
  ...NO_STORE,
  Vary: ["Authorization", "Cookie", ...extra].join(", "),
});

/** Default cap for JSON bodies: every request body this app accepts is far smaller. */
export const MAX_JSON_BYTES = 16 * 1024;

/**
 * The request body as JSON, or null when it's missing, not JSON, or larger than `maxBytes`.
 * The size is checked on the declared length and again on the bytes actually read.
 */
export async function readJson<T = unknown>(request: Request, maxBytes = MAX_JSON_BYTES): Promise<T | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  } catch {
    return null;
  }
}
