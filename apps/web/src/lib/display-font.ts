import { Archivo } from "next/font/google";

/**
 * The players' pages' display face: Archivo's width axis gives condensed
 * numerals and names, the sports-broadcast look the rest of the app doesn't
 * need. Scoped to those pages (`--font-display`); everything else keeps the
 * system font.
 */
export const displayFont = Archivo({
  subsets: ["latin", "latin-ext"],
  axes: ["wdth"],
  variable: "--font-display",
  display: "swap",
});
