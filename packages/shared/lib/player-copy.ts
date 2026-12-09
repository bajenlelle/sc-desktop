import type { Lang } from "./lang";
import type { LineStat } from "./player-games";
import type { RankedStat, RankLabel } from "./player-ranks";

/**
 * Copy for the players' "Who are you?" and "Your games" screens, shared by the
 * web (/my-games) and the mobile app (the Me tab). Each app
 * picks the language its own way (lib/lang's rule: Swedish unless the
 * reader's first language is English). The key with a URL (`downloadUrl`)
 * is web-only: the iOS app links nowhere (App Store 3.1.3).
 */
export type PlayerLang = Lang;

/** A game's minutes and made/attempted splits ("8/14"), null where the box score has none. */
export interface Shooting {
  min: number | null;
  fg: string | null;
  three: string | null;
  ft: string | null;
}


/** 1:a, 2:a, 3:e … 21:a, 22:a; 11:e and 12:e. */
function svOrdinal(n: number): string {
  const last = n % 10;
  const teen = n % 100 === 11 || n % 100 === 12;
  return `${n}:${(last === 1 || last === 2) && !teen ? "a" : "e"}`;
}

function enOrdinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${suffix}`;
}

const SV_NOUN: Record<RankedStat, string> = { ppg: "poäng", rpg: "returer", apg: "assist", spg: "steals", bpg: "block" };
const EN_NOUN: Record<RankedStat, string> = { ppg: "points", rpg: "rebounds", apg: "assists", spg: "steals", bpg: "blocks" };

const sv = {
  claimTitle: "Vem är du?",
  claimBody: "Välj dig själv i ligans spelarlista, så visar vi dina matcher och din statistik.",
  suggestedHeader: "Är det här du?",
  confirm: "Det här är jag",
  notMe: "Det är inte jag",
  claimSkip: "Hoppa över",
  claimAgain: "Leta i listan igen",
  // "Who are you?" skipped: My games shows how to get clips without being in the list.
  notListedHero: "Klipp dina matcher själv.",
  notListedLine: "Dra in matchvideon i datorappen, så klipper Scoutable den åt dig.",
  notListedSteps: [
    { image: "import", title: "Importera matchen", body: "Varje skott blir ett klipp." },
    { image: "playlist", title: "Samla dina bästa spel", body: "Alla i en spellista." },
    { image: "export", title: "Dela videon", body: "Till Instagram eller laget." },
  ] as { image: "import" | "playlist" | "export"; title: string; body: string }[],
  notListedFree: "Två matcher gratis.",
  claimAgainMeta: "SBL, Superettan och Basketettan",
  cancel: "Avbryt",
  saving: "Sparar…",
  saveFailed: "Det gick inte att spara. Försök igen.",
  rosterHeader: (team: string) => `Spelare i ${team}`,
  searchHeader: "Sök efter ditt namn",
  searchPlaceholder: "Namn, lag eller tröjnummer",
  searchLoading: "Hämtar spelarlistan…",
  searchFailed: "Spelarlistan kunde inte hämtas.",
  noMatch: (q: string) => `Ingen spelare matchar ”${q}”.`,
  notFoundHeader: "Hittar du dig inte?",
  notFoundBody:
    "Listan har spelarna i SBL, Superettan och Basketettan. Spelar du i en annan serie kan du klippa dina matcher själv i datorappen.",
  number: (n: string) => `nr ${n}`,
  doneTitle: (first: string) => `Klart, ${first}.`,
  doneBody: "Här är din säsong: varje match med din rad.",
  doneAction: "Visa mina matcher",

  gamesTitle: "Dina matcher",
  loadingGames: "Hämtar dina matcher…",
  gamesFailed: "Matcherna kunde inte hämtas.",
  tryAgain: "Försök igen",
  noGames: "Inga spelade matcher än den här säsongen.",
  notYou: "Byt spelare",
  averagesHeader: (gp: number) => `Snitt per match, ${gp} ${gp === 1 ? "match" : "matcher"}`,
  avgLabels: { ppg: "poäng", rpg: "returer", apg: "assist", spg: "steals" },
  seasonHeader: "Säsongen",
  versus: (team: string) => `mot ${team}`,
  won: "V",
  lost: "F",
  tied: "O",
  didNotPlay: "Spelade inte",
  unknownLine: "Statistiken saknas just nu",
  stat: ((s: LineStat, n: number) =>
    s === "tpm" ? (n === 1 ? "trea" : "treor") : { pts: "p", reb: "ret", ast: "ass", stl: "stl", blk: "blk" }[s]) as (
    s: LineStat,
    n: number,
  ) => string,
  noVideoTitle: "Ingen video än",
  noVideoBody: "När matchen finns i Scoutable får du varje poäng, assist och steal som ett eget klipp.",
  shooting: (m: Shooting) =>
    [
      m.min !== null ? `${m.min} min` : null,
      m.fg ? `${m.fg} skott` : null,
      m.three ? `${m.three} treor` : null,
      m.ft ? `${m.ft} straffar` : null,
    ]
      .filter(Boolean)
      .join(" · "),
  clipYourself: "Klipp själv",
  clipYourselfBody: "Scoutable klipper hela matchen åt dig i datorappen för Mac och Windows.",
  download: "Ladda ner Scoutable",
  downloadUrl: "https://scoutable.se/download",
  emailLink: "Mejla mig länken",
  emailLinkBody: "Öppna mejlet på din dator, så kommer du rätt.",
  emailResult: {
    sent: "Skickat. Titta i inkorgen.",
    too_soon: "Vi skickade nyss en. Försök igen om några minuter.",
    disabled: "Det gick inte att skicka just nu. Försök igen senare.",
    error: "Det gick inte att skicka just nu. Försök igen senare.",
  },
  statShort: { ppg: "poäng", rpg: "returer", apg: "assist" },
  rank: (r: RankLabel) => (r.kind === "place" ? `${svOrdinal(r.place)} i ligan` : `topp ${r.percent} %`),
  bestFact: (stat: RankedStat, r: RankLabel, league: string, value: string) =>
    r.kind === "place"
      ? `${svOrdinal(r.place)} bäst i ${league} på ${SV_NOUN[stat]}, ${value} per match.`
      : `Topp ${r.percent} % i ${league} på ${SV_NOUN[stat]}, ${value} per match.`,
  minutesFact: (mpg: string, gs: number | null, gp: number) =>
    gs !== null ? `${mpg} minuter i snitt, ${gs} starter på ${gp} matcher.` : `${mpg} minuter i snitt på ${gp} matcher.`,
  doubleDoubles: (n: number) => (n === 1 ? "En dubbel-dubbel." : `${n} dubbel-dubblar.`),
  formTitle: "Formen",
  formUnit: "poäng per match",
  win: "Vinst",
  loss: "Förlust",
  highsHeader: "Säsongsrekord",
  highStat: { pts: "poäng", reb: "returer", ast: "assist" } as Record<"pts" | "reb" | "ast", string>,
  highAgainst: (opp: string, date: string) => `mot ${opp} · ${date}`,
  recordShort: "Rekord",
  /** Under the form chart: the newest games against the season. diff is signed, values formatted. */
  formSentence: (n: number, ppg: string, diff: number, diffText: string) =>
    `Senaste ${n} matcherna: ${ppg} poäng i snitt, ${
      diff >= 0.5 ? `${diffText} mer än säsongen.` : diff <= -0.5 ? `${diffText} under säsongen.` : "i nivå med säsongen."
    }`,
  bestTitle: (opp: string) => `Säsongsbästa mot ${opp}`,
  bestWith: (reb: number, ast: number) =>
    [reb > 0 ? `${reb} returer` : null, ast > 0 ? `${ast} assist` : null].filter(Boolean).join(" och "),
  bestMeta: (date: string, won: boolean, score: string) => `${date} · ${won ? "vinst" : "förlust"} ${score}`,
  logMeta: (games: number, wins: number, losses: number) => `${games} matcher · ${wins} vinster, ${losses} förluster`,
  bandTitle: "Klipp dina matcher själv",
  bandBody: "Datorappen klipper hela matchen åt dig: varje poäng, assist och steal blir ett eget klipp. Gratis för Mac och Windows.",
  shareSeason: "Dela ditt kort",
  shareGame: "Dela matchen",
  cardTitleSeason: "Ditt kort",
  cardTitleGame: "Matchkortet",
  cardHint: "Lägg upp det i din story.",
  cardVariant: "Format",
  variantCard: "Kort",
  variantSticker: "Klistermärke",
  stickerHint: "Genomskinlig bakgrund: lägg den på ett eget foto i din story.",
  making: "Gör kortet…",
  makeFailed: "Kortet kunde inte göras.",
  share: "Dela",
  save: "Spara bild",
  seasonFooter: (season: string, league: string) => `Säsongen ${season} · ${league}`,
  gamePointsLabel: (opp: string) => `poäng mot ${opp}`,
  gameLineLong: (reb: number, ast: number, stl: number, blk: number) =>
    [
      reb > 0 ? `${reb} ${reb === 1 ? "retur" : "returer"}` : null,
      ast > 0 ? `${ast} assist` : null,
      stl > 0 ? `${stl} ${stl === 1 ? "steal" : "steals"}` : null,
      blk > 0 ? `${blk} block` : null,
    ]
      .filter(Boolean)
      .join(" · "),
  gameMeta: (won: boolean, score: string, date: string) => `${won ? "Vinst" : "Förlust"} ${score} · ${date}`,
  seasonBestBadge: "Säsongsbästa",
  switchTo: "English",
};

export type PlayerCopy = typeof sv;

const en: PlayerCopy = {
  claimTitle: "Who are you?",
  claimBody: "Pick yourself from the league's player list to see your games and stats.",
  suggestedHeader: "Is this you?",
  confirm: "This is me",
  notMe: "That's not me",
  claimSkip: "Skip for now",
  claimAgain: "Look in the list again",
  notListedHero: "Clip your games yourself.",
  notListedLine: "Drop the game video into the desktop app and Scoutable clips it for you.",
  notListedSteps: [
    { image: "import", title: "Import the game", body: "Every shot becomes a clip." },
    { image: "playlist", title: "Collect your best plays", body: "All in one playlist." },
    { image: "export", title: "Share the video", body: "To Instagram or your team." },
  ],
  notListedFree: "Two games free.",
  claimAgainMeta: "SBL, Superettan and Basketettan",
  cancel: "Cancel",
  saving: "Saving…",
  saveFailed: "Couldn't save. Try again.",
  rosterHeader: (team: string) => `Players on ${team}`,
  searchHeader: "Search for your name",
  searchPlaceholder: "Name, team or shirt number",
  searchLoading: "Loading the player list…",
  searchFailed: "Couldn't load the player list.",
  noMatch: (q: string) => `No player matches “${q}”.`,
  notFoundHeader: "Can't find yourself?",
  notFoundBody:
    "The list covers SBL, Superettan and Basketettan. In another league, you can clip your games yourself in the desktop app.",
  number: (n: string) => `#${n}`,
  doneTitle: (first: string) => `You're in, ${first}.`,
  doneBody: "Here's your season: every game with your line.",
  doneAction: "Show my games",

  gamesTitle: "Your games",
  loadingGames: "Loading your games…",
  gamesFailed: "Couldn't load your games.",
  tryAgain: "Try again",
  noGames: "No games played yet this season.",
  notYou: "Change player",
  averagesHeader: (gp: number) => `Per game, ${gp} ${gp === 1 ? "game" : "games"}`,
  avgLabels: { ppg: "points", rpg: "rebounds", apg: "assists", spg: "steals" },
  seasonHeader: "This season",
  versus: (team: string) => `vs ${team}`,
  won: "W",
  lost: "L",
  tied: "T",
  didNotPlay: "Didn't play",
  unknownLine: "Stats unavailable right now",
  stat: (s, n) => (s === "tpm" ? (n === 1 ? "three" : "threes") : { pts: "pts", reb: "reb", ast: "ast", stl: "stl", blk: "blk" }[s]),
  noVideoTitle: "No video yet",
  noVideoBody: "Once the game is in Scoutable, every basket, assist and steal is its own clip.",
  shooting: (m) =>
    [
      m.min !== null ? `${m.min} min` : null,
      m.fg ? `FG ${m.fg}` : null,
      m.three ? `3P ${m.three}` : null,
      m.ft ? `FT ${m.ft}` : null,
    ]
      .filter(Boolean)
      .join(" · "),
  clipYourself: "Clip it yourself",
  clipYourselfBody: "Scoutable clips the whole game for you in the desktop app for Mac and Windows.",
  download: "Download Scoutable",
  downloadUrl: "https://scoutable.se/en/download",
  emailLink: "Email me the link",
  emailLinkBody: "Open the email on your computer to get started.",
  emailResult: {
    sent: "Sent. Check your inbox.",
    too_soon: "We just sent one. Try again in a few minutes.",
    disabled: "Couldn't send it right now. Try again later.",
    error: "Couldn't send it right now. Try again later.",
  },
  statShort: { ppg: "points", rpg: "rebounds", apg: "assists" },
  rank: (r) => (r.kind === "place" ? `${enOrdinal(r.place)} in the league` : `top ${r.percent}%`),
  bestFact: (stat, r, league, value) =>
    r.kind === "place"
      ? `${enOrdinal(r.place)} in ${league} for ${EN_NOUN[stat]}, ${value} a game.`
      : `Top ${r.percent}% in ${league} for ${EN_NOUN[stat]}, ${value} a game.`,
  minutesFact: (mpg, gs, gp) =>
    gs !== null ? `${mpg} minutes a game, ${gs} starts in ${gp} games.` : `${mpg} minutes a game over ${gp} games.`,
  doubleDoubles: (n) => (n === 1 ? "One double-double." : `${n} double-doubles.`),
  formTitle: "Form",
  formUnit: "points per game",
  win: "Win",
  loss: "Loss",
  highsHeader: "Season highs",
  highStat: { pts: "points", reb: "rebounds", ast: "assists" },
  highAgainst: (opp, date) => `vs ${opp} · ${date}`,
  recordShort: "High",
  formSentence: (n, ppg, diff, diffText) =>
    `Last ${n} games: ${ppg} points a game, ${
      diff >= 0.5 ? `${diffText} above the season.` : diff <= -0.5 ? `${diffText} below the season.` : "level with the season."
    }`,
  bestTitle: (opp) => `Season high against ${opp}`,
  bestWith: (reb, ast) => [reb > 0 ? `${reb} rebounds` : null, ast > 0 ? `${ast} assists` : null].filter(Boolean).join(" and "),
  bestMeta: (date, won, score) => `${date} · ${won ? "won" : "lost"} ${score}`,
  logMeta: (games, wins, losses) => `${games} games · ${wins} wins, ${losses} losses`,
  bandTitle: "Clip your games yourself",
  bandBody: "The desktop app clips the whole game for you: every basket, assist and steal is its own clip. Free for Mac and Windows.",
  shareSeason: "Share your card",
  shareGame: "Share this game",
  cardTitleSeason: "Your card",
  cardTitleGame: "Game card",
  cardHint: "Post it to your story.",
  cardVariant: "Format",
  variantCard: "Card",
  variantSticker: "Sticker",
  stickerHint: "Transparent background: lay it over a photo of your own in your story.",
  making: "Making your card…",
  makeFailed: "Couldn't make the card.",
  share: "Share",
  save: "Save image",
  seasonFooter: (season, league) => `${season} season · ${league}`,
  gamePointsLabel: (opp) => `points vs ${opp}`,
  gameLineLong: (reb, ast, stl, blk) =>
    [
      reb > 0 ? `${reb} ${reb === 1 ? "rebound" : "rebounds"}` : null,
      ast > 0 ? `${ast} ${ast === 1 ? "assist" : "assists"}` : null,
      stl > 0 ? `${stl} ${stl === 1 ? "steal" : "steals"}` : null,
      blk > 0 ? `${blk} ${blk === 1 ? "block" : "blocks"}` : null,
    ]
      .filter(Boolean)
      .join(" · "),
  gameMeta: (won, score, date) => `${won ? "Won" : "Lost"} ${score} · ${date}`,
  seasonBestBadge: "Season high",
  switchTo: "Svenska",
};

export const PLAYER_COPY: Record<PlayerLang, PlayerCopy> = { sv, en };
