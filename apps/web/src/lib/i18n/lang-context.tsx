"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { LANG_COOKIE, type Lang } from "@scoutable/shared/lib/lang";

interface LangValue {
  lang: Lang;
  /** Switches every screen and remembers the choice for a year. */
  setLang: (lang: Lang) => void;
}

const LangContext = createContext<LangValue>({ lang: "sv", setLang: () => {} });

/**
 * The reader's language for the whole app. The server decides the first value
 * (lib/i18n/server.ts: the cookie, else Accept-Language), so the first paint
 * and hydration agree; a switch writes the cookie and re-renders in place.
 */
export function LangProvider({ initial, children }: { initial: Lang; children: React.ReactNode }) {
  const [lang, setState] = useState<Lang>(initial);
  const setLang = useCallback((next: Lang) => {
    setState(next);
    try {
      document.cookie = `${LANG_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
      document.documentElement.lang = next;
    } catch {
      // A blocked cookie only means the choice isn't remembered.
    }
  }, []);
  const value = useMemo(() => ({ lang, setLang }), [lang, setLang]);
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export function useLang(): LangValue {
  return useContext(LangContext);
}

/** A copy object in both languages: `en` must have every key `sv` has. */
export type Copy<T> = { sv: T; en: T };

/** The reader's copy from a two-language object. */
export function useCopy<T>(copy: Copy<T>): T {
  return copy[useLang().lang];
}
