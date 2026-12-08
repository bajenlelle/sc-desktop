import type { Copy } from "@/lib/i18n";
import type { Lang } from "@scoutable/shared/lib/lang";
import type { MoveSummary } from "@scoutable/shared/lib/space-move";
import type { MoveDuplicate, MoveErrorToken } from "@scoutable/shared/types/space-move";

/** The coach's own screens: getting started, shared playlists, sharing and moving content to a club. */

type ResendResult = "sent" | "too_soon" | "disabled" | "error";

const svItems = (games: number, playlists: number, folders = 0) => {
  const parts: string[] = [];
  if (games > 0) parts.push(`${games} ${games === 1 ? "match" : "matcher"}`);
  if (playlists > 0) parts.push(`${playlists} ${playlists === 1 ? "spellista" : "spellistor"}`);
  if (parts.length === 0 && folders > 0) parts.push(`${folders} ${folders === 1 ? "mapp" : "mappar"}`);
  return parts.join(" och ");
};

const enItems = (games: number, playlists: number, folders = 0) => {
  const parts: string[] = [];
  if (games > 0) parts.push(`${games} game${games === 1 ? "" : "s"}`);
  if (playlists > 0) parts.push(`${playlists} playlist${playlists === 1 ? "" : "s"}`);
  if (parts.length === 0 && folders > 0) parts.push(`${folders} folder${folders === 1 ? "" : "s"}`);
  return parts.join(" and ");
};

const sv = {
  // Get started
  getStarted: "Kom igång",
  yourTeam: "Ditt lag",
  welcome: "Välkommen till Scoutable",
  welcomeBody: "Klipp dina matcher och dela dem med laget.",
  checklistTitle: "Lagets första spellista",
  progress: (done: number, total: number) => `${done} av ${total} klart`,
  tasks: {
    desktop: { title: "Ladda ner datorappen", body: "Där klipper du matcherna." },
    import: { title: "Importera första matchen", body: "Varje skott blir ett klipp av sig självt." },
    share: { title: "Dela en spellista", body: "Du ser vem som har tittat." },
    invite: { title: "Bjud in spelarna", body: "De får spellistorna i mobilen." },
  },
  stepDone: "Klart",
  stepNotDone: "Inte klart än",
  openApp: "Öppna datorappen",
  inDesktopApp: "Det gör du i datorappen.",
  allDone: "Allt klart. Laget har sina klipp i mobilen.",
  clipsN: (n: number) => `${n} klipp`,
  download: "Hämta appen till datorn",
  downloadNote: "Mac och Windows. En exempelmatch väntar.",
  downloadHref: "https://scoutable.se/download",
  joinWithCode: "Gå med i ett lag med kod",
  yourPlan: "Din plan",
  // After the email button on a phone: "eller öppna scoutable.se/download på datorn".
  orOpenBefore: "eller öppna ",
  orOpenAfter: " på datorn",
  resendButton: "Mejla mig länken",
  resendResults: {
    sent: "Skickat. Kolla inkorgen.",
    too_soon: "Vi skickade nyss ett. Försök igen om några minuter.",
    disabled: "Det gick inte att skicka just nu. Försök igen senare.",
    error: "Det gick inte att skicka just nu. Försök igen senare.",
  } satisfies Record<ResendResult, string>,

  // Shared playlists (the coach's view)
  sort: { recent: "Senast delade", least: "Minst sedda först", name: "Namn" },
  sortLabel: "Sortera",
  figPlaylists: (n: number): string => (n === 1 ? "spellista" : "spellistor"),
  // The same word in the plural in Swedish; English needs the count.
  figClips: ((): string => "klipp") as (n: number) => string,
  figWatched: ((): string => "spelare har tittat") as (n: number) => string,
  behind: (n: number) => `${n} spelare har inte tittat klart`,
  behindTitle: "Visa spellistor som någon inte har tittat klart på",
  nothingShared: "Inget delat än",
  nothingSharedBody: "Dela en spellista från datorappen, så ser du här vem som har tittat på vad.",
  getApp: "Hämta datorappen",
  issues: (n: number) =>
    n === 1
      ? "En spellista har klipp som mottagarna inte ser än. Ladda upp dem från datorappen."
      : `${n} spellistor har klipp som mottagarna inte ser än. Ladda upp dem från datorappen.`,
  show: "Visa",
  showAll: "Visa alla",
  segAll: "Alla",
  segNotFinished: "Inte klara",
  segFinished: "Klara",
  team: "Lag",
  allTeams: "Alla lag",
  direct: "Direkt till medlemmar",
  nothingHere: "Inget här",
  nothingHereBody: "Inga delade spellistor matchar filtren.",
  clearFilters: "Rensa filter",
  remind: "Påminn",
  remindTitle: (n: number) => `Påminn de ${n} som inte har tittat klart`,
  reminded: "Påmind",
  remindedToast: (name: string) => `Påminnelse skickad till ${name}`,
  remindedN: (n: number) => `${n} spelare påminda`,
  remindedPartial: (sent: number, failed: number) => `${sent} påminda, ${failed} gick inte att skicka`,
  alreadyReminded: "Alla har redan fått en påminnelse nyligen",
  remindFailed: "Påminnelserna gick inte att skicka. Försök igen.",
  linkCopied: "Länken är kopierad",
  linkCopyFailed: "Länken gick inte att kopiera",
  membersN: (n: number) => `${n} ${n === 1 ? "medlem" : "medlemmar"}`,
  noRecipients: "Inga mottagare",
  sharedAgo: (ago: string) => `delad ${ago}`,
  notUploaded: (n: number) =>
    n === 1 ? "1 klipp är inte uppladdat, så mottagarna ser det inte" : `${n} klipp är inte uppladdade, så mottagarna ser dem inte`,
  finishedOf: (done: number, total: number) => `${done} av ${total} klara`,
  showRecipients: "Visa mottagarna",
  hideRecipients: "Dölj mottagarna",
  more: "Mer",
  watchAsPlayer: "Titta som spelare",
  copyLink: "Kopiera länk",
  share: "Dela…",
  noRecipientsYet: "Inga mottagare än. Dela spellistan med ett lag eller en spelare.",
  statusDone: "Klar",
  statusStarted: "Påbörjad",
  statusNotStarted: "Inte påbörjad",
  noActivity: "Ingen aktivitet",
  latestLabel: "Senast delad",
  seenAll: "har sett allt",
  remindN: (n: number) => `Påminn ${n}`,
  allSeen: "Alla har sett den",
  overview: (clips: number, playlists: number, watchers: number, recipients: number) =>
    `${clips} klipp i ${playlists} ${playlists === 1 ? "spellista" : "spellistor"} · ${watchers} av ${recipients} spelare har tittat`,
  remindPerson: (name: string) => `Påminn ${name}`,
  lastActive: (ago: string) => `Senast aktiv ${ago}`,
  watchedOfClips: (n: number, total: number) => `${n} av ${total} klipp`,

  // Share recipients
  teams: "Lag",
  members: "Medlemmar",
  selectedN: (n: number) => `${n} ${n === 1 ? "vald" : "valda"}`,
  searchMembers: "Sök medlemmar",
  noMatch: (q: string) => `Ingen matchar ”${q}”.`,
  noMembers: "Inga lagmedlemmar att dela med.",
  unknown: "Okänd",

  // Move to a club
  moveTitle: (club: string) => `Flytta till ${club}`,
  moveTitleNoClub: "Flytta till en klubb",
  moveEyebrow: "Från ditt personliga utrymme",
  moveSubtitle: "Matcher och spellistor flyttas in i klubben. Det går inte att flytta tillbaka.",
  backToProfile: "Tillbaka till profilen",
  noClub: "Ingen klubb att flytta till",
  noClubBody: "Gå med i eller skapa en klubb som tränare eller admin för att flytta innehåll dit.",
  intoClub: "Till klubben",
  licenseExpired: "Licensen har gått ut",
  loadFailed: "Innehållet gick inte att läsa in",
  loadFailedBody: "Ditt innehåll gick inte att läsa in. Försök igen.",
  tryAgain: "Försök igen",
  nothingToMove: "Inget att flytta",
  nothingToMoveBody: "Inga matcher eller spellistor i ditt personliga utrymme.",
  playlists: "Spellistor",
  games: "Matcher",
  clear: "Rensa",
  selectAll: "Markera alla",
  noPlaylists: "Inga spellistor i ditt personliga utrymme.",
  noGames: "Inga matcher i ditt personliga utrymme.",
  playlistsFooter: "En spellista tar med sig matcherna som klippen kommer från.",
  gamesFooter: "Exempelmatchen stannar i ditt personliga utrymme.",
  brings: (n: number) => `tar med ${n} ${n === 1 ? "match" : "matcher"}`,
  usedByPlaylist: "Används av en spellista du flyttar",
  selectFolder: (name: string) => `Markera mappen ${name}`,
  selectPlaylist: (name: string) => `Markera spellistan ${name}`,
  selectGame: (name: string) => `Markera matchen ${name}`,
  items: svItems,
  chooseWhat: "Välj vad som ska flyttas",
  moveItems: (games: number, playlists: number, folders: number) => `Flytta ${svItems(games, playlists, folders)}`,
  confirmTitle: (s: MoveSummary, club: string) => `Flytta ${svItems(s.games, s.playlists, s.folders)} till ${club}?`,
  confirmBody: (club: string) =>
    `De lämnar ditt personliga utrymme. I ${club} ser bara du dem tills du delar en spellista. Du kan inte flytta tillbaka dem, och om du lämnar ${club} stannar de där.`,
  confirmNotes: (s: MoveSummary, club: string) =>
    [
      s.merges === 1 && `En match finns redan i ${club}. Dina klipp läggs till den.`,
      s.merges > 1 && `${s.merges} matcher finns redan i ${club}. Dina klipp läggs till dem.`,
      s.secondCopies === 1 && `En match finns också i ${club} men går inte att slå ihop, så ${club} får en andra kopia.`,
      s.secondCopies > 1 && `${s.secondCopies} matcher finns också i ${club} men går inte att slå ihop, så ${club} får andra kopior.`,
      s.stayingPlaylists === 1 && "En spellista som stannar i ditt personliga utrymme använder matcherna. Den behåller sina klipp.",
      s.stayingPlaylists > 1 &&
        `${s.stayingPlaylists} spellistor som stannar i ditt personliga utrymme använder matcherna. De behåller sina klipp.`,
      s.sharedPlaylists === 1 && "Den gamla delningen på en spellista tas bort.",
      s.sharedPlaylists > 1 && `Den gamla delningen på ${s.sharedPlaylists} spellistor tas bort.`,
    ].filter((n): n is string => typeof n === "string"),
  duplicate: (dup: MoveDuplicate, club: string) =>
    dup.mergeable
      ? { label: `Finns redan i ${club} · Slås ihop`, detail: null }
      : {
          label: `Finns redan i ${club} · Flyttas som en andra kopia`,
          detail:
            dup.reason === "plays_differ"
              ? "Händelserna skiljer sig mellan kopiorna"
              : dup.reason === "video_differs"
                ? "Kopiorna har olika video eller synk"
                : dup.reason === "stats_source_differs"
                  ? "Kopiorna hämtar händelserna från olika källor"
                  : null,
        },
  moveError: (token: MoveErrorToken, club: string) => {
    switch (token) {
      case "license_locked":
        return `Licensen för ${club} har gått ut. Förnya den för att flytta innehåll dit.`;
      case "not_staff":
        return `Bara tränare och admins i ${club} kan flytta innehåll dit.`;
      case "not_movable":
      case "demo_not_movable":
      case "folder_has_other_space_content":
        return "Något har ändrats sedan listan lästes in. Läs in den igen och försök på nytt.";
      case "too_many":
        return "För mycket för en flytt. Flytta i mindre omgångar.";
      case "nothing_to_move":
        return "Markera minst en match eller spellista.";
      default:
        return "Innehållet gick inte att flytta. Inget har ändrats.";
    }
  },
  lockedBody: (club: string) => `Licensen för ${club} har gått ut. Förnya den för att flytta innehåll dit.`,
  moving: "Flyttar…",
  moveTo: (club: string) => `Flytta till ${club}`,
  cancel: "Avbryt",
  moved: (club: string) => `Flyttat till ${club}`,
  movedBody: (items: string, club: string) => `${items}. Öppna dem i datorappen, i ${club}.`,
  openClub: (club: string) => `Öppna ${club}`,
};

export const COACH_COPY: Copy<typeof sv> = {
  sv,
  en: {
    getStarted: "Get started",
    yourTeam: "Your team",
    welcome: "Welcome to Scoutable",
    welcomeBody: "Clip your games and share them with your team.",
    checklistTitle: "Your team's first playlist",
    progress: (done, total) => `${done} of ${total} done`,
    tasks: {
      desktop: { title: "Download the desktop app", body: "Where you clip your games." },
      import: { title: "Import your first game", body: "Every shot becomes a clip by itself." },
      share: { title: "Share a playlist", body: "You see who has watched." },
      invite: { title: "Invite your players", body: "They get your playlists on their phones." },
    },
    stepDone: "Done",
    stepNotDone: "Not done yet",
    openApp: "Open the desktop app",
    inDesktopApp: "You do this in the desktop app.",
    allDone: "All done. Your team has its clips on their phones.",
    clipsN: (n) => `${n} clip${n === 1 ? "" : "s"}`,
    download: "Get the app for your computer",
    downloadNote: "Mac and Windows. A sample game is waiting.",
    downloadHref: "https://scoutable.se/en/download",
    joinWithCode: "Join a team with a code",
    yourPlan: "Your plan",
    orOpenBefore: "or open ",
    orOpenAfter: " on your computer",
    resendButton: "Email me the link",
    resendResults: {
      sent: "Sent. Check your inbox.",
      too_soon: "We just sent one. Try again in a few minutes.",
      disabled: "We couldn't send it right now. Try again later.",
      error: "We couldn't send it right now. Try again later.",
    },

    sort: { recent: "Recently shared", least: "Least watched first", name: "Name" },
    sortLabel: "Sort",
    figPlaylists: (n) => (n === 1 ? "playlist" : "playlists"),
    figClips: (n) => (n === 1 ? "clip" : "clips"),
    figWatched: (n) => (n === 1 ? "player has watched" : "players have watched"),
    behind: (n) => `${n} ${n === 1 ? "player hasn't" : "players haven't"} finished`,
    behindTitle: "Show playlists someone hasn't finished",
    nothingShared: "Nothing shared yet",
    nothingSharedBody: "Share a playlist from the desktop app and you'll see here who has watched what.",
    getApp: "Get the desktop app",
    issues: (n) =>
      n === 1
        ? "1 playlist has clips recipients can't see yet. Upload them from the desktop app."
        : `${n} playlists have clips recipients can't see yet. Upload them from the desktop app.`,
    show: "Show",
    showAll: "Show all",
    segAll: "All",
    segNotFinished: "Not finished",
    segFinished: "Finished",
    team: "Team",
    allTeams: "All teams",
    direct: "Direct to members",
    nothingHere: "Nothing here",
    nothingHereBody: "No shared playlists match these filters.",
    clearFilters: "Clear filters",
    remind: "Remind",
    remindTitle: (n) => `Remind the ${n} who haven't finished`,
    reminded: "Reminded",
    remindedToast: (name) => `Reminder sent to ${name}`,
    remindedN: (n) => `Reminded ${n} player${n === 1 ? "" : "s"}`,
    remindedPartial: (sent, failed) => `Reminded ${sent}, ${failed} failed`,
    alreadyReminded: "Everyone was already reminded recently",
    remindFailed: "Couldn't send reminders. Try again.",
    linkCopied: "Link copied",
    linkCopyFailed: "Couldn't copy the link",
    membersN: (n) => `${n} member${n === 1 ? "" : "s"}`,
    noRecipients: "No recipients",
    sharedAgo: (ago) => `shared ${ago}`,
    notUploaded: (n) =>
      n === 1 ? "1 clip isn't uploaded, so recipients can't see it" : `${n} clips aren't uploaded, so recipients can't see them`,
    finishedOf: (done, total) => `${done} of ${total} finished`,
    showRecipients: "Show recipients",
    hideRecipients: "Hide recipients",
    more: "More",
    watchAsPlayer: "Watch as a player",
    copyLink: "Copy link",
    share: "Share…",
    noRecipientsYet: "No recipients yet. Share this playlist with a team or a player.",
    statusDone: "Finished",
    statusStarted: "In progress",
    statusNotStarted: "Not started",
    noActivity: "No activity",
    latestLabel: "Latest share",
    seenAll: "have watched it all",
    remindN: (n) => `Remind ${n}`,
    allSeen: "Everyone has watched it",
    overview: (clips, playlists, watchers, recipients) =>
      `${clips} clip${clips === 1 ? "" : "s"} in ${playlists} playlist${playlists === 1 ? "" : "s"} · ${watchers} of ${recipients} players have watched`,
    remindPerson: (name) => `Remind ${name}`,
    lastActive: (ago) => `Last active ${ago}`,
    watchedOfClips: (n, total) => `${n} of ${total} clips`,

    teams: "Teams",
    members: "Members",
    selectedN: (n) => `${n} selected`,
    searchMembers: "Search members",
    noMatch: (q) => `No one matches “${q}”.`,
    noMembers: "No team members to share with.",
    unknown: "Unknown",

    moveTitle: (club) => `Move to ${club}`,
    moveTitleNoClub: "Move to a club",
    moveEyebrow: "From your personal space",
    moveSubtitle: "Games and playlists move into the club. You can't move them back.",
    backToProfile: "Back to profile",
    noClub: "No club to move into",
    noClubBody: "Join or create a club as a coach or admin to move content there.",
    intoClub: "Into",
    licenseExpired: "License expired",
    loadFailed: "Content couldn't be loaded",
    loadFailedBody: "Your content couldn't be loaded. Try again.",
    tryAgain: "Try again",
    nothingToMove: "Nothing to move",
    nothingToMoveBody: "No games or playlists in your personal space.",
    playlists: "Playlists",
    games: "Games",
    clear: "Clear",
    selectAll: "Select all",
    noPlaylists: "No playlists in your personal space.",
    noGames: "No games in your personal space.",
    playlistsFooter: "A playlist brings the games its clips come from.",
    gamesFooter: "The sample game stays in your personal space.",
    brings: (n) => `brings ${n} game${n === 1 ? "" : "s"}`,
    usedByPlaylist: "Used by a playlist you're moving",
    selectFolder: (name) => `Select folder ${name}`,
    selectPlaylist: (name) => `Select playlist ${name}`,
    selectGame: (name) => `Select game ${name}`,
    items: enItems,
    chooseWhat: "Choose what to move",
    moveItems: (games, playlists, folders) => `Move ${enItems(games, playlists, folders)}`,
    confirmTitle: (s, club) => `Move ${enItems(s.games, s.playlists, s.folders)} to ${club}?`,
    confirmBody: (club) =>
      `They leave your personal space. In ${club}, only you see them until you share a playlist. You can't move them back, and if you leave ${club} they stay there.`,
    confirmNotes: (s, club) =>
      [
        s.merges === 1 && `1 game is already in ${club}. Your clips join that copy.`,
        s.merges > 1 && `${s.merges} games are already in ${club}. Your clips join those copies.`,
        s.secondCopies === 1 && `1 game is also in ${club} but can't be merged, so ${club} gets a second copy.`,
        s.secondCopies > 1 && `${s.secondCopies} games are also in ${club} but can't be merged, so ${club} gets second copies.`,
        s.stayingPlaylists === 1 && "1 playlist that stays in your personal space uses these games. It keeps its clips.",
        s.stayingPlaylists > 1 &&
          `${s.stayingPlaylists} playlists that stay in your personal space use these games. They keep their clips.`,
        s.sharedPlaylists === 1 && "Old sharing on 1 playlist is removed.",
        s.sharedPlaylists > 1 && `Old sharing on ${s.sharedPlaylists} playlists is removed.`,
      ].filter((n): n is string => typeof n === "string"),
    duplicate: (dup, club) =>
      dup.mergeable
        ? { label: `Already in ${club} · Will be merged`, detail: null }
        : {
            label: `Already in ${club} · Moves as a second copy`,
            detail:
              dup.reason === "plays_differ"
                ? "The plays differ between the two copies"
                : dup.reason === "video_differs"
                  ? "The copies use different video or sync"
                  : dup.reason === "stats_source_differs"
                    ? "The copies take their plays from different sources"
                    : null,
          },
    moveError: (token, club) => {
      switch (token) {
        case "license_locked":
          return `${club}'s license has expired. Renew it to move content there.`;
        case "not_staff":
          return `Only coaches and admins of ${club} can move content there.`;
        case "not_movable":
        case "demo_not_movable":
        case "folder_has_other_space_content":
          return "Some items changed since the list loaded. Reload it and try again.";
        case "too_many":
          return "Too many items for one move. Move them in smaller batches.";
        case "nothing_to_move":
          return "Select at least one game or playlist.";
        default:
          return "Content couldn't be moved. Nothing was changed.";
      }
    },
    lockedBody: (club) => `${club}'s license has expired. Renew it to move content there.`,
    moving: "Moving…",
    moveTo: (club) => `Move to ${club}`,
    cancel: "Cancel",
    moved: (club) => `Moved to ${club}`,
    movedBody: (items, club) => `${items}. Open them in the desktop app, in ${club}.`,
    openClub: (club) => `Open ${club}`,
  },
};

/** The reader's locale for Intl: Swedish order and words, or British English. */
export function localeOf(lang: Lang): string {
  return lang === "sv" ? "sv-SE" : "en-GB";
}

/** "nyss", "för 5 min sedan", "för 2 dagar sedan", then the date: how long ago something happened. */
export function formatAgo(iso: string | null | undefined, lang: Lang, now: number = Date.now()): string | null {
  if (!iso) return null;
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return null;
  const mins = Math.floor((now - then) / 60000);
  const sv = lang === "sv";
  if (mins < 1) return sv ? "nyss" : "just now";
  if (mins < 60) return sv ? `för ${mins} min sedan` : `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return sv ? `för ${hours} tim sedan` : `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return sv ? `för ${days} ${days === 1 ? "dag" : "dagar"} sedan` : `${days}d ago`;
  return new Date(then).toLocaleDateString(localeOf(lang), { day: "numeric", month: "short" });
}
