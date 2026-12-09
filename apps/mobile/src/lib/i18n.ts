/**
 * Which language the app speaks: Swedish, unless the phone's first language
 * is English (the web's rule, `pickLang` in @scoutable/shared/lib/lang). The
 * phone decides; there is no switch. Read once at launch: changing the
 * system language restarts the app on both platforms.
 *
 * Copy lives per area in `src/lib/i18n/messages/<area>.ts` as `Copy<T>`
 * objects (`{ sv, en }`, `en` typed as `typeof sv`), the same shape as the
 * web's `apps/web/src/lib/i18n`, and screens read it with `useCopy`.
 */
import { I18nManager, NativeModules, Platform } from "react-native";
import { pickLang, type Lang } from "@scoutable/shared/lib/lang";

export type { Lang };

/** A copy object in both languages: `en` must have every key `sv` has. */
export type Copy<T> = { sv: T; en: T };

function deviceLanguages(): string[] {
  try {
    if (Platform.OS === "ios") {
      const s = NativeModules.SettingsManager?.settings as { AppleLanguages?: string[]; AppleLocale?: string } | undefined;
      const list = s?.AppleLanguages ?? (s?.AppleLocale ? [s.AppleLocale] : []);
      if (list.length > 0) return list;
    } else {
      const id = (I18nManager.getConstants() as { localeIdentifier?: string }).localeIdentifier;
      if (id) return [id.replace("_", "-")];
    }
  } catch {
    // Fall through to Intl.
  }
  try {
    return [Intl.DateTimeFormat().resolvedOptions().locale];
  } catch {
    return [];
  }
}

export const LANG: Lang = pickLang(null, deviceLanguages());

export function useLang(): Lang {
  return LANG;
}

/** The reader's copy from a two-language object. */
export function useCopy<T>(copy: Copy<T>): T {
  return copy[LANG];
}

/** For code outside components (alerts, toasts, analytics-free helpers). */
export function copyOf<T>(copy: Copy<T>): T {
  return copy[LANG];
}
