"use client";

/**
 * Tries the MetaTrader 5 app on load: an Android intent (opens the app, else its Play Store page),
 * or the metatrader5:// scheme elsewhere. In-app browsers (Telegram's included) often block a
 * redirect nobody tapped, so the same link is always offered as a button.
 */
import { useEffect, useState } from "react";

const SCHEME = "metatrader5://";
const PLAY_STORE = "https://play.google.com/store/apps/details?id=net.metaquotes.metatrader5";
const APP_STORE = "https://apps.apple.com/app/metatrader-5/id413251709";
const ANDROID_INTENT = `intent://#Intent;scheme=metatrader5;package=net.metaquotes.metatrader5;S.browser_fallback_url=${encodeURIComponent(PLAY_STORE)};end`;

type Platform = "android" | "ios" | "other";

function detect(): Platform {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return "android";
  // iPadOS reports itself as a Mac; touch points give it away.
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
  return "other";
}

export function OpenMt5() {
  const [platform, setPlatform] = useState<Platform | null>(null);

  useEffect(() => {
    const p = detect();
    setPlatform(p);
    if (p !== "other") window.location.href = p === "android" ? ANDROID_INTENT : SCHEME;
  }, []);

  const href = platform === "android" ? ANDROID_INTENT : SCHEME;
  const store = platform === "ios" ? APP_STORE : PLAY_STORE;

  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas px-6 text-fg">
      <div className="w-full max-w-sm rounded-lg border border-line bg-panel p-6 text-center">
        <h1 className="text-lg font-semibold">MetaTrader 5 нээж байна…</h1>
        <p className="mt-2 text-sm text-fg-2">Opening MetaTrader 5. If nothing happens, tap the button.</p>
        <a
          href={href}
          className="mt-6 block rounded-md bg-bull px-4 py-3 font-semibold text-bull-ink focus-visible:outline-2 focus-visible:outline-focus"
        >
          📱 MT5 апп нээх
        </a>
        {platform === "other" ? (
          <p className="mt-4 text-xs text-fg-3">MetaTrader 5 opens from a phone with the app installed.</p>
        ) : (
          <a href={store} className="mt-4 block text-xs text-fg-3 underline">
            Апп суулгаагүй бол / Install MetaTrader 5
          </a>
        )}
      </div>
    </main>
  );
}
