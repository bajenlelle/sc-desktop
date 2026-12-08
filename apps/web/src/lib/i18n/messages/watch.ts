import type { Copy } from "@/lib/i18n";

/** The players' watch view: the story bar, the play card, the queue's filters, "Next" and the end card. */
const sv = {
  position: (i: number, n: number) => `${i} / ${n}`,
  previous: "Föregående klipp",
  next: "Nästa klipp",
  you: "Du",
  onCourt: "Du är på planen",
  metres: (m: string) => `${m} m`,
  made: "i",
  missed: "miss",
  coach: "Tränaren",
  upNext: "Nästa",
  stay: "Stanna kvar",
  filterAll: (n: number) => `Alla ${n}`,
  filterMine: (n: number) => `Dina ${n}`,
  filterNotes: (n: number) => `Kommentarer ${n}`,
  allWatched: (n: number) => (n === 1 ? "Klippet är sett" : `Alla ${n} klipp sedda`),
  yourPlays: "Dina klipp",
  rewatchMine: "Se dina klipp igen",
  restart: "Börja om",
  close: "Stäng",
  swipeHint: "Svep för nästa klipp",
};

const en: typeof sv = {
  position: (i, n) => `${i} / ${n}`,
  previous: "Previous clip",
  next: "Next clip",
  you: "You",
  onCourt: "You're on court",
  metres: (m) => `${m} m`,
  made: "made",
  missed: "missed",
  coach: "Coach",
  upNext: "Next",
  stay: "Stay here",
  filterAll: (n) => `All ${n}`,
  filterMine: (n) => `Yours ${n}`,
  filterNotes: (n) => `Notes ${n}`,
  allWatched: (n) => (n === 1 ? "Clip watched" : `All ${n} clips watched`),
  yourPlays: "Your plays",
  rewatchMine: "Watch your plays again",
  restart: "Start over",
  close: "Close",
  swipeHint: "Swipe for the next clip",
};

export const WATCH_COPY: Copy<typeof sv> = { sv, en };
