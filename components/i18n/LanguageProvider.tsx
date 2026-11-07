"use client";

/**
 * Current language (English or Mongolian) for the whole app, remembered in
 * localStorage. No i18n library: `t` is just the dictionary for the
 * current language (lib/i18n/dictionary.ts).
 *
 * The server always renders English. The stored choice is read through
 * useSyncExternalStore, which hydrates with the server value and then
 * switches, so a saved "mn" never causes a hydration mismatch.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { DICTIONARIES, LANGS, type Dict, type Lang } from "@/lib/i18n/dictionary";

const STORAGE_KEY = "gold-desk:lang";
const listeners = new Set<() => void>();

function readLang(): Lang {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return LANGS.includes(saved as Lang) ? (saved as Lang) : "en";
  } catch {
    return "en";
  }
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  // Keep other tabs in step.
  const onStorage = (e: StorageEvent) => e.key === STORAGE_KEY && onChange();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}

interface LanguageContextValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: Dict;
}

const LanguageContext = createContext<LanguageContextValue>({
  lang: "en",
  setLang: () => {},
  t: DICTIONARIES.en,
});

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const lang = useSyncExternalStore(subscribe, readLang, () => "en" as Lang);

  const setLang = useCallback((next: Lang) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Private mode: the choice lasts until reload.
    }
    listeners.forEach((l) => l());
  }, []);

  // Screen readers pick their voice from <html lang>.
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const value = useMemo(() => ({ lang, setLang, t: DICTIONARIES[lang] }), [lang, setLang]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export const useI18n = () => useContext(LanguageContext);
