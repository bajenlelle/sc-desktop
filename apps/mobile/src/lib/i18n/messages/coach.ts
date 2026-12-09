import type { Copy, Lang } from "@/lib/i18n";
import { relativeTimeLang } from "@/lib/format-lang";

/**
 * The coach's Shared by me: the latest share as the hero, the rest as rows,
 * and who it reached in a sheet. The same words as the web's
 * apps/web/src/lib/i18n/messages/coach.ts where the screens say the same thing.
 */
const sv = {
  latestLabel: "Senast delad",
  seenAll: "har sett allt",
  remindN: (n: number) => `Påminn ${n}`,
  allSeen: "Alla har sett den",
  overview: (clips: number, playlists: number, watchers: number, recipients: number) =>
    `${clips} klipp i ${playlists} ${playlists === 1 ? "spellista" : "spellistor"} · ${watchers} av ${recipients} spelare har tittat`,
  behind: (n: number) => `${n} spelare har inte tittat klart`,
  behindHint: "Visar spellistor som någon inte har tittat klart på",
  clipsN: (n: number) => `${n} klipp`,
  membersN: (n: number) => `${n} ${n === 1 ? "medlem" : "medlemmar"}`,
  noRecipients: "Inga mottagare",
  sharedAgo: (ago: string) => `delad ${ago}`,
  finishedOf: (done: number, total: number) => `${done} av ${total} klara`,
  notUploaded: (n: number) =>
    n === 1 ? "1 klipp är inte uppladdat, så mottagarna ser det inte" : `${n} klipp är inte uppladdade, så mottagarna ser dem inte`,
  issues: (n: number) =>
    n === 1
      ? "En spellista har klipp som mottagarna inte ser än. Ladda upp dem från datorappen."
      : `${n} spellistor har klipp som mottagarna inte ser än. Ladda upp dem från datorappen.`,
  show: "Visa",
  showAll: "Visa alla",
  chipsLabel: "Visa",
  segAll: "Alla",
  segNotFinished: "Inte klara",
  segFinished: "Klara",
  segIssues: "Uppladdningsproblem",
  allTeams: "Alla lag",
  direct: "Direkt till medlemmar",
  filters: "Filter",
  sortLabel: "Sortera",
  sort: { recent: "Senast delade", least: "Minst sedda först", name: "Namn" },
  nothingShared: "Inget delat än",
  nothingSharedBody: "Dela en spellista från datorappen, så ser du här vem som har tittat på vad.",
  nothingSharedClub:
    "Dela en spellista från datorappen, så ser du här vem som har tittat på vad. Ny klubb? Skapa lag och bjud in tränare och spelare på webben.",
  nothingHere: "Inget här",
  nothingHereBody: "Inga delade spellistor matchar filtren.",
  clearFilters: "Rensa filter",
  showRecipients: "Visar vem den delades med",
  // Recipients
  done: "Klar",
  remindTitle: (n: number) => `Påminn de ${n} som inte har tittat klart`,
  remindPerson: (name: string) => `Påminn ${name}`,
  reminded: "Påmind",
  lastActive: (ago: string) => `Senast aktiv ${ago}`,
  noActivity: "Ingen aktivitet än",
  watchedOfClips: (n: number, total: number) => `${n} av ${total} klipp`,
  statusDone: "har sett allt",
  noRecipientsYet: "Inga mottagare än. Dela spellistan med ett lag eller en spelare.",
  watchAsPlayer: "Titta som spelare",
  watchAsPlayerA11y: (name: string) => `Titta på ${name} som spelare`,
  // Reminders
  remindedN: (n: number) => `${n} spelare påminda`,
  remindedPartial: (sent: number, failed: number) => `${sent} påminda, ${failed} gick inte att skicka`,
  alreadyReminded: "Alla har redan fått en påminnelse det senaste dygnet",
  remindFailedTitle: "Påminnelserna gick inte att skicka",
  remindFailed: "Försök igen om en stund.",
  remindOneFailed: "Påminnelsen gick inte att skicka",
};

const en: typeof sv = {
  latestLabel: "Latest share",
  seenAll: "have watched it all",
  remindN: (n) => `Remind ${n}`,
  allSeen: "Everyone has watched it",
  overview: (clips, playlists, watchers, recipients) =>
    `${clips} clip${clips === 1 ? "" : "s"} in ${playlists} playlist${playlists === 1 ? "" : "s"} · ${watchers} of ${recipients} players have watched`,
  behind: (n) => `${n} ${n === 1 ? "player hasn't" : "players haven't"} finished`,
  behindHint: "Shows playlists someone hasn't finished",
  clipsN: (n) => `${n} clip${n === 1 ? "" : "s"}`,
  membersN: (n) => `${n} member${n === 1 ? "" : "s"}`,
  noRecipients: "No recipients",
  sharedAgo: (ago) => `shared ${ago}`,
  finishedOf: (done, total) => `${done} of ${total} finished`,
  notUploaded: (n) =>
    n === 1 ? "1 clip isn't uploaded, so recipients can't see it" : `${n} clips aren't uploaded, so recipients can't see them`,
  issues: (n) =>
    n === 1
      ? "1 playlist has clips recipients can't see yet. Upload them from the desktop app."
      : `${n} playlists have clips recipients can't see yet. Upload them from the desktop app.`,
  show: "Show",
  showAll: "Show all",
  chipsLabel: "Show",
  segAll: "All",
  segNotFinished: "Not finished",
  segFinished: "Finished",
  segIssues: "Upload issues",
  allTeams: "All teams",
  direct: "Direct to members",
  filters: "Filters",
  sortLabel: "Sort",
  sort: { recent: "Recently shared", least: "Least watched first", name: "Name" },
  nothingShared: "Nothing shared yet",
  nothingSharedBody: "Share a playlist from the desktop app and you'll see here who has watched what.",
  nothingSharedClub:
    "Share a playlist from the desktop app and you'll see here who has watched what. New club? Create teams and invite coaches and players on the web.",
  nothingHere: "Nothing here",
  nothingHereBody: "No shared playlists match these filters.",
  clearFilters: "Clear filters",
  showRecipients: "Shows who it was shared with",
  done: "Done",
  remindTitle: (n) => `Remind the ${n} who haven't finished`,
  remindPerson: (name) => `Remind ${name}`,
  reminded: "Reminded",
  lastActive: (ago) => `Last active ${ago}`,
  noActivity: "No activity yet",
  watchedOfClips: (n, total) => `${n} of ${total} clips`,
  statusDone: "has watched it all",
  noRecipientsYet: "No recipients yet. Share this playlist with a team or a player.",
  watchAsPlayer: "Watch as a player",
  watchAsPlayerA11y: (name) => `Watch ${name} as a player`,
  remindedN: (n) => `Reminded ${n} player${n === 1 ? "" : "s"}`,
  remindedPartial: (sent, failed) => `Reminded ${sent}, ${failed} couldn't be sent`,
  alreadyReminded: "Everyone was already reminded in the last 24 hours",
  remindFailedTitle: "Couldn't send reminders",
  remindFailed: "Try again in a moment.",
  remindOneFailed: "Couldn't send the reminder",
};

export const COACH_COPY: Copy<typeof sv> = { sv, en };

/**
 * How long ago, to follow "delad" or "Senast aktiv": "för 3 tim sedan",
 * "i går", "nyss", "22 nov" (Swedish needs "för" before "… sedan"); English
 * as relativeTimeLang has it. Null when there is no time.
 */
export function agoPhrase(iso: string | null | undefined, lang: Lang): string | null {
  const ago = relativeTimeLang(iso, lang);
  if (!ago) return null;
  return lang === "sv" && ago.endsWith("sedan") ? `för ${ago}` : ago;
}
