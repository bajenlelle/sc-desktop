/**
 * The desktop's real help articles (apps/desktop/src/help), read from disk:
 * each one parses, sits in a topic the Help page has, and links only to
 * articles and screenshots that exist. The desktop has no unit tests of its
 * own, and a file that doesn't parse would otherwise only show in the app.
 */
import { describe, expect, it } from "vitest";
import { buildHelpIndex, loadHelpArticles, searchHelp, type HelpBlock } from "../help-center";

// node:fs by a specifier TypeScript doesn't resolve: the mobile app typechecks every shared file without Node's
// types, and changing its tsconfig could change its OTA fingerprint.
type Fs = { readdirSync(path: URL): string[]; readFileSync(path: URL, encoding: "utf8"): string };
const { readdirSync, readFileSync } = (await import(/* @vite-ignore */ `node:${"fs"}`)) as Fs;

const HELP = new URL("../../../../apps/desktop/src/help/", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, HELP), "utf8");

const files = Object.fromEntries(
  readdirSync(new URL("articles/", HELP))
    .filter((f) => f.endsWith(".md"))
    .map((f) => [`./articles/${f}`, read(`articles/${f}`)]),
);
// categories.ts imports its icons from lucide, so its ids are read from the text.
const categoryIds = [...read("categories.ts").matchAll(/\bid: "([^"]+)"/g)].map((m) => m[1]);
const images = new Set(readdirSync(new URL("images/", HELP)));

const skipped: string[] = [];
const ARTICLES = loadHelpArticles(files, categoryIds, (slug, error) => skipped.push(`${slug}: ${error.message}`));
const slugs = new Set(ARTICLES.map((a) => a.slug));

function links(blocks: HelpBlock[]): string[] {
  return blocks.flatMap((b) => {
    const lines = b.type === "paragraph" || b.type === "callout" ? [b.inlines] : b.type === "steps" || b.type === "list" ? b.items : [];
    return lines.flat().flatMap((i) => (i.type === "link" ? [i.href] : []));
  });
}

describe("the desktop's help articles", () => {
  it("are all there and all parse", () => {
    expect(Object.keys(files).length).toBeGreaterThan(0);
    expect(skipped).toEqual([]);
    expect(ARTICLES).toHaveLength(Object.keys(files).length);
  });

  it("each sit in a topic the Help page has", () => {
    for (const a of ARTICLES) expect(categoryIds, a.slug).toContain(a.category);
  });

  it("link only to articles that exist", () => {
    for (const a of ARTICLES) {
      for (const href of links(a.blocks).filter((h) => h.startsWith("help:"))) expect(slugs, `${a.slug} → ${href}`).toContain(href.slice(5));
    }
  });

  it("show only screenshots that exist", () => {
    for (const a of ARTICLES) {
      for (const b of a.blocks) if (b.type === "image" && b.src) expect(images, `${a.slug} → ${b.src}`).toContain(b.src);
    }
  });

  it("answer questions asked the way coaches ask them", () => {
    const index = buildHelpIndex(ARTICLES);
    const first = (q: string) => searchHelp(index, q)[0]?.article.slug;
    expect(first("import")).toBe("import-a-game");
    expect(first("can't import")).toBe("import-a-game");
    expect(first("won't export")).toBe("export-a-playlist");
    expect(searchHelp(index, "why is my clip early").map((r) => r.article.slug)).toContain("fix-clip-timing");
  });
});
