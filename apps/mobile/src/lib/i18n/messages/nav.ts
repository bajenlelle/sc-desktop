import type { Copy } from "@/lib/i18n";

/** The tab bar and the root screens' bars. */
const sv = {
  playlists: "Spellistor",
  reports: "Rapporter",
  me: "Jag",
  sharedByMe: "Delat av mig",
  sharedWithMe: "Delat med mig",
  newCount: (label: string, n: number) => `${label}, ${n} nya`,
  settings: (name: string) => `Inställningar, ${name}`,
  account: "Konto",
};

const en: typeof sv = {
  playlists: "Playlists",
  reports: "Reports",
  me: "Me",
  sharedByMe: "Shared by me",
  sharedWithMe: "Shared with me",
  newCount: (label, n) => `${label}, ${n} new`,
  settings: (name) => `Settings, ${name}`,
  account: "Account",
};

export const NAV_COPY: Copy<typeof sv> = { sv, en };
