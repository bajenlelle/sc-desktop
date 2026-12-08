import { cookies, headers } from "next/headers";
import { LANG_COOKIE, parseAcceptLanguage, pickLang, type Lang } from "@scoutable/shared/lib/lang";

/** The legacy cookie the players' pages wrote before every screen spoke both languages. */
const LEGACY_COOKIE = "sc_player_lang";

/** The reader's language on the server: their choice (cookie), else the browser's first language. */
export async function getLang(): Promise<Lang> {
  const jar = await cookies();
  const chosen = jar.get(LANG_COOKIE)?.value ?? jar.get(LEGACY_COOKIE)?.value ?? null;
  const accept = (await headers()).get("accept-language");
  return pickLang(chosen, parseAcceptLanguage(accept));
}
