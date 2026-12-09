"use client";

import { useLang } from "@/lib/i18n";
import { PLAYER_COPY, type PlayerCopy, type PlayerLang } from "@scoutable/shared/lib/player-copy";

export { PLAYER_COPY, type PlayerCopy, type PlayerLang, type Shooting } from "@scoutable/shared/lib/player-copy";


/** The landing page that an "Ask your coach" message links to. */
export const ASK_COACH_URL = "https://scoutable.se/players?utm_source=player&utm_campaign=ask_coach";

/** The reader's language and the player screens' copy (the app-wide language, lib/i18n). */
export function usePlayerLang(): { lang: PlayerLang; t: PlayerCopy; setLang: (l: PlayerLang) => void } {
  const { lang, setLang } = useLang();
  return { lang, t: PLAYER_COPY[lang], setLang };
}
