import { eventLabel } from "@scoutable/shared/lib/events";
import type { PlayByPlayEvent } from "@scoutable/shared/types/match";
import type { Copy } from "@/lib/i18n";

/**
 * Copy for the playlists a player watches (/my-playlists: the feed, the watch
 * view, the coach's share dialog) and the player chrome every video on the
 * web shares. Swedish first: the players are Swedish teenagers.
 */

/** "nyss", "5 min sedan", "3 tim sedan", "2 d sedan", then the date. */
function agoIn(locale: string, words: { now: string; min: (n: number) => string; hour: (n: number) => string; day: (n: number) => string }) {
  return (iso?: string | null): string | null => {
    if (!iso) return null;
    const then = new Date(iso).getTime();
    if (Number.isNaN(then)) return null;
    const mins = Math.floor((Date.now() - then) / 60000);
    if (mins < 1) return words.now;
    if (mins < 60) return words.min(mins);
    const hours = Math.floor(mins / 60);
    if (hours < 24) return words.hour(hours);
    const days = Math.floor(hours / 24);
    if (days < 7) return words.day(days);
    return new Date(then).toLocaleDateString(locale, { day: "numeric", month: "short" });
  };
}

/** The play as a Swedish player says it: "Trea i", "Bollvinst", "Off. retur". */
function svEventLabel(e: PlayByPlayEvent): string {
  const sub = e.subType?.toLowerCase() ?? "";
  switch (e.type) {
    case "2pt":
      return e.isSuccessful ? "Tvåa i" : "Tvåa miss";
    case "3pt":
      return e.isSuccessful ? "Trea i" : "Trea miss";
    case "freethrow":
      return e.isSuccessful ? "Straff i" : "Straff miss";
    case "rebound":
      if (sub === "offensivedeadball") return "Inkast";
      if (sub.includes("off")) return "Off. retur";
      if (sub.includes("def")) return "Def. retur";
      return "Retur";
    case "turnover":
      if (sub === "badpass") return "Dålig passning";
      if (sub === "ballhandling") return "Bollhantering";
      if (sub === "travel") return "Steg";
      if (sub === "24sec") return "Skottklocka";
      if (sub === "outofbounds") return "Utanför";
      return "Bolltapp";
    case "steal":
      return "Bollvinst";
    case "foul":
      if (sub === "offensive") return "Offensiv foul";
      if (["technical", "benchtechnical", "coachtechnical"].includes(sub)) return "Teknisk foul";
      if (sub === "unsportsmanlike") return "Osportslig foul";
      if (sub === "disqualifying") return "Diskvalificerande";
      if (sub === "flagrant" || sub === "disruptive") return "Flagrant foul";
      return "Foul";
    case "foulon":
      return "Fälld";
    case "block":
      return "Block";
    case "assist":
      return "Assist";
    case "timeout":
      return "Timeout";
    default:
      return e.type;
  }
}

const sv = {
  // Page
  title: "Spellistor",
  titleShared: "Delade spellistor",
  sharedByMe: "Delat av mig",
  sharedWithMe: "Delat med mig",
  searchPlaylists: "Sök spellistor",
  fromFilter: "Från",
  fromEveryone: "Från alla",
  from: (name: string) => `Från ${name}`,
  teamFilter: "Lag",
  allTeams: "Alla lag",
  directShares: "Delat med mig",
  // Share dialog
  shareTitle: "Dela spellista",
  shareBody: (name: string) => `Välj lagen och personerna som kan titta på ”${name}”.`,
  unshipped: (n: number) =>
    n === 1
      ? "1 klipp är inte uppladdat än, så mottagarna ser det inte. Ladda upp det i datorappen."
      : `${n} klipp är inte uppladdade än, så mottagarna ser dem inte. Ladda upp dem i datorappen.`,
  stopSharing: "Sluta dela",
  cancel: "Avbryt",
  done: "Klar",
  shareFailed: "Delningen kunde inte ändras",
  // Watch view header
  yourPlaylist: "Din spellista",
  yourCoach: "din tränare",
  clipCount: (n: number) => `${n} klipp`,
  emptyOwn: "Inga klipp än. Lägg till klipp i datorappen.",
  emptyStaff: "Inga klipp att titta på än.",
  emptyPlayer: "Inga klipp än. Din tränare laddar kanske upp dem just nu.",
  // Feed
  emptyTitle: "Inga spellistor än",
  emptyBody: "När din tränare delar klipp hamnar de här, och du får ett mejl.",
  emptyBodyStaff: "Spellistor som andra tränare delar med dig hamnar här.",
  aCoach: "Din tränare",
  heroContinue: "Fortsätt där du slutade",
  heroNewOne: "Nytt från din tränare",
  heroNewMany: (n: number) => `${n} nya spellistor`,
  resume: "Fortsätt",
  watch: "Titta",
  clipsLeft: (left: number, total: number) => `${left} av ${total} klipp kvar`,
  caughtUp: "Du har sett allt. Nästa spellista hamnar här.",
  show: "Visa",
  all: "Alla",
  filterNew: "Nya",
  filterProgress: "Påbörjade",
  filterWatched: "Sedda",
  sectionNew: "Nytt",
  sectionProgress: "Fortsätt titta",
  sectionWatched: "Sedda",
  newBadge: "Ny",
  watchedAll: "Sedd",
  noMatchTitle: "Inget här",
  noMatchBody: "Inga spellistor matchar filtren.",
  clearFilters: "Rensa filter",
  ago: agoIn("sv-SE", {
    now: "nyss",
    min: (n) => `${n} min sedan`,
    hour: (n) => `${n} tim sedan`,
    day: (n) => (n === 1 ? "i går" : `${n} dagar sedan`),
  }),
  // Watch view
  clips: "Klipp",
  watchedOf: (w: number, t: number) => `${w} av ${t} sedda`,
  play: "Spela",
  period: (n: number) => `P${n}`,
  noteFromCoach: "Tränarens anteckning",
  drawingsOnClip: "Ritningar på klippet",
  playing: "Spelas",
  watchedMark: "Sett",
  textCard: "Textkort",
  showing: "Visas",
  eventLabel: svEventLabel,
  /** Read out after the player's name on their own plays (the row's marker says it visually). */
  yourPlay: "du",
  // Welcome note on the first visit
  welcomeTitle: "Välkommen till Scoutable",
  dismiss: "Stäng",
  welcomeStaff: {
    before: "Spellistor som andra tränare delar med dig hamnar här. Importera matcher, klipp och dela med laget i ",
    link: "datorappen",
    after: ".",
  },
  welcomePlayer: {
    before: "När din tränare delar klipp hamnar de här, och du får ett mejl när något nytt kommer. Din säsong och dina matcher finns under ",
    link: "Dina matcher",
    after: ".",
  },
  welcomeMember: {
    before: "När din tränare delar klipp hamnar de här, och du får ett mejl när något nytt kommer. Egna matcher och highlights gör du i ",
    link: "datorappen",
    after: ".",
  },
};

export const PLAYLISTS_COPY: Copy<typeof sv> = {
  sv,
  en: {
    title: "Playlists",
    titleShared: "Shared playlists",
    sharedByMe: "Shared by me",
    sharedWithMe: "Shared with me",
    searchPlaylists: "Search playlists",
    fromFilter: "From",
    fromEveryone: "From everyone",
    from: (name) => `From ${name}`,
    teamFilter: "Team",
    allTeams: "All teams",
    directShares: "Shared with me",
    shareTitle: "Share playlist",
    shareBody: (name) => `Choose the teams and members who can watch “${name}”.`,
    unshipped: (n) =>
      n === 1
        ? "1 clip isn't uploaded yet, so recipients don't see it. Upload it from the desktop app."
        : `${n} clips aren't uploaded yet, so recipients don't see them. Upload them from the desktop app.`,
    stopSharing: "Stop sharing",
    cancel: "Cancel",
    done: "Done",
    shareFailed: "Couldn't update sharing",
    yourPlaylist: "Your playlist",
    yourCoach: "your coach",
    clipCount: (n) => `${n} clip${n === 1 ? "" : "s"}`,
    emptyOwn: "No clips yet. Add clips to this playlist in the desktop app.",
    emptyStaff: "No clips to watch yet.",
    emptyPlayer: "No clips yet. Your coach may still be uploading them.",
    emptyTitle: "No playlists yet",
    emptyBody: "When your coach shares clips, they land here and you get an email.",
    emptyBodyStaff: "Playlists other coaches share with you land here.",
    aCoach: "Your coach",
    heroContinue: "Pick up where you left off",
    heroNewOne: "New from your coach",
    heroNewMany: (n) => `${n} new playlists`,
    resume: "Resume",
    watch: "Watch",
    clipsLeft: (left, total) => `${left} of ${total} clips left`,
    caughtUp: "You've watched everything. The next playlist lands here.",
    show: "Show",
    all: "All",
    filterNew: "New",
    filterProgress: "Started",
    filterWatched: "Watched",
    sectionNew: "New",
    sectionProgress: "Keep watching",
    sectionWatched: "Watched",
    newBadge: "New",
    watchedAll: "Watched",
    noMatchTitle: "Nothing here",
    noMatchBody: "No playlists match these filters.",
    clearFilters: "Clear filters",
    ago: agoIn("en-GB", {
      now: "just now",
      min: (n) => `${n}m ago`,
      hour: (n) => `${n}h ago`,
      day: (n) => (n === 1 ? "yesterday" : `${n}d ago`),
    }),
    clips: "Clips",
    watchedOf: (w, t) => `${w} of ${t} watched`,
    play: "Play",
    period: (n) => `Q${n}`,
    noteFromCoach: "Note from your coach",
    drawingsOnClip: "Drawings on this clip",
    playing: "Playing",
    watchedMark: "Watched",
    textCard: "Text card",
    showing: "Showing",
    eventLabel,
    yourPlay: "you",
    welcomeTitle: "Welcome to Scoutable",
    dismiss: "Dismiss",
    welcomeStaff: {
      before: "Playlists other coaches share with you land here. Import games, cut clips and share them with your team in the ",
      link: "desktop app",
      after: ".",
    },
    welcomePlayer: {
      before: "When your coach shares clips, they land here and you get an email. Your season and your games are under ",
      link: "Your games",
      after: ".",
    },
    welcomeMember: {
      before: "When your coach shares clips, they land here and you get an email. Import your own games and make highlights in the ",
      link: "desktop app",
      after: ".",
    },
  },
};

const playerSv = {
  previousClip: "Föregående klipp",
  replayClip: "Spela om klippet",
  play: "Spela",
  pause: "Pausa",
  nextClip: "Nästa klipp",
  stop: "Stoppa",
  playbackSpeed: "Uppspelningshastighet",
  fullScreen: "Helskärm",
  exitFullScreen: "Lämna helskärm",
  done: "Klar",
  position: (index: number, total: number) => `${index} av ${total}`,
  clipPosition: "Var i klippet",
  drawing: (seconds: number) => `Ritning, ${seconds} s`,
  cantLoad: "Klippet kunde inte laddas. Kontrollera anslutningen och försök igen.",
  cantPlay: "Klippet går inte att spela i den här webbläsaren.",
  coachNote: "Tränarens anteckning: ",
};

/** The video player's controls and messages, wherever a clip plays on the web. */
export const PLAYER_CHROME_COPY: Copy<typeof playerSv> = {
  sv: playerSv,
  en: {
    previousClip: "Previous clip",
    replayClip: "Replay clip",
    play: "Play",
    pause: "Pause",
    nextClip: "Next clip",
    stop: "Stop",
    playbackSpeed: "Playback speed",
    fullScreen: "Full screen",
    exitFullScreen: "Exit full screen",
    done: "Done",
    position: (index, total) => `${index} of ${total}`,
    clipPosition: "Clip position",
    drawing: (seconds) => `Drawing, ${seconds} s`,
    cantLoad: "Can't load this clip. Check your connection and try again.",
    cantPlay: "This clip can't be played in this browser.",
    coachNote: "Note from your coach: ",
  },
};
