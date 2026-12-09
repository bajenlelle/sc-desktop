import type { Copy } from "@/lib/i18n";

/** The settings sheet. */
const sv = {
  club: "Klubb",
  clubSwitch: (name: string) => `Klubb: ${name}. Byt klubb`,
};

const en: typeof sv = {
  club: "Club",
  clubSwitch: (name) => `Club: ${name}. Switch club`,
};

export const SETTINGS_COPY: Copy<typeof sv> = { sv, en };
