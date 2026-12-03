/**
 * A video's suggested file name from its title: letters of any language, digits, spaces and hyphens kept
 * ("Recruiting tape · Örebro – Fryshuset" → "Recruiting tape Örebro – Fryshuset.mp4"), anything a file system or a
 * share sheet may refuse dropped, runs of spaces made one.
 */
/** Names Windows keeps for devices, whatever the extension ("Con.mp4" can't be saved). */
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function videoFileName(title: string, opts: { vertical?: boolean; fallback?: string } = {}): string {
  const base = title
    .normalize("NFC")
    .replace(/[^\p{L}\p{N} \-–]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
    .trim();
  const name = WINDOWS_RESERVED.test(base) ? `${base} video` : base;
  return `${name || opts.fallback || "Video"}${opts.vertical ? " (vertical)" : ""}.mp4`;
}
