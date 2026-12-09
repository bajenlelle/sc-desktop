import type { Copy } from "@/lib/i18n";

/**
 * The Me tab's own lines; everything the web's /my-games also says comes
 * from PLAYER_COPY (@scoutable/shared/lib/player-copy). App Store 3.1.3: the
 * desktop lines are instructions for later, from a computer, never a link or
 * a button (see the tab's header comment).
 */
const sv = {
  title: "Jag",
  noTeamTitle: "Vilket lag spelar du i?",
  noTeamBody: "Välj ditt lag, så hittar vi dig i spelarlistan.",
  chooseTeam: "Välj lag",
  emptyRoster: "Vi hittar ingen spelarlista för ditt lag än.",
  reelTitle: "Dina bästa plays, klippta runt dig",
  reelBody: "Desktop-appen hittar varje poäng, block och steal med ditt namn och gör klara Reels i 9:16.",
  reelHow: "Gratis för Mac och Windows. Hämta den på scoutable.se på datorn och logga in med det här kontot.",
  reelLabel: "En spelares highlights: hans poäng från en match, var och en beskuren runt honom på höjden",
  gameClips: (n: number) => (n === 1 ? "1 klipp från matchen" : `${n} klipp från matchen`),
  noVideoHow: "Lägg till matchen i desktop-appen, så hittar den dina plays.",
  close: "Stäng",
  cardLabel: (name: string, number: string | null, team: string | null) =>
    [number ? `Nummer ${number}` : null, name, team].filter(Boolean).join(", "),
};

const en: typeof sv = {
  title: "Me",
  noTeamTitle: "Which team do you play for?",
  noTeamBody: "Pick your team and we'll find you on its player list.",
  chooseTeam: "Choose team",
  emptyRoster: "We can't find a player list for your team yet.",
  reelTitle: "Your best plays, framed around you",
  reelBody: "The desktop app finds every basket, block and steal with your name and makes Reels in 9:16.",
  reelHow: "Free for Mac and Windows. Get it at scoutable.se on your computer and sign in with this account.",
  reelLabel: "A player's highlight video: his baskets from one game, each framed around him in portrait",
  gameClips: (n) => (n === 1 ? "1 clip from the game" : `${n} clips from the game`),
  noVideoHow: "Add the game in the desktop app and it finds your plays.",
  close: "Close",
  cardLabel: (name, number, team) => [number ? `Number ${number}` : null, name, team].filter(Boolean).join(", "),
};

export const ME_COPY: Copy<typeof sv> = { sv, en };
