/**
 * Team names as a small screen shows them: the club words dropped
 * ("Alviks Basketbollklubb" → "Alviks") and a three-letter code for a cover
 * or a crest disc ("ALV"). League feeds leave team codes empty (Genius and
 * Profixio both send ""), so the code comes from the name. Pure, so tested.
 */

/** Words that say "club" rather than which club; dropped unless nothing else is left. */
const CLUB_WORDS = new Set([
  "basketbollklubb",
  "basketbollklubben",
  "basketklubb",
  "basketklubben",
  "basketbollförening",
  "basketbollforening",
  "basketboll",
  "basket",
  "basketball",
  "club",
  "klubb",
  "bbk",
  "bk",
  "bf",
  "bbf",
  "ik",
  "if",
  "sk",
  "ff",
  "fc",
  "ungdomsklubb",
]);

function words(name: string): string[] {
  return name.trim().split(/\s+/).filter(Boolean);
}

/** The name without its club words: "Alviks Basketbollklubb" → "Alviks", "IK Eos Lund" → "Eos Lund". */
export function shortTeamName(name: string): string {
  const all = words(name);
  const kept = all.filter((w) => !CLUB_WORDS.has(w.toLowerCase().replace(/[.,]/g, "")));
  return (kept.length ? kept : all).join(" ");
}

/** Three letters for a cover or a disc: "Hammarby Basket" → "HAM", "IK Eos Lund" → "EOS"; "" for no name. */
export function teamShortCode(name: string): string {
  const short = shortTeamName(name).replace(/[^\p{L}\p{N}]/gu, "");
  return short.slice(0, 3).toLocaleUpperCase("sv");
}
