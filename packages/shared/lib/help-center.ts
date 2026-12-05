/**
 * The desktop's help center: articles written as Markdown files
 * (`apps/desktop/src/help/articles/*.md`), read into blocks the Help page
 * draws, and searched as the coach types. Pure: the desktop hands it the
 * files' text.
 *
 * An article file is a small front matter block and a body:
 *
 *   ---
 *   title: Import a game
 *   category: importing
 *   summary: Pick the game, link your video and set the tip-off.
 *   order: 1
 *   keywords: upload, add game, video, recording
 *   ---
 *
 * The body is a Markdown subset, all an article needs and nothing more:
 * `##`/`###` headings, paragraphs, numbered steps (`1.`), bullets (`-`),
 * callouts (`> Tip: …`, `> Note: …`, `> Warning: …`), screenshots
 * (`![What it shows](file.png)`, or `()` for a placeholder until one is
 * added), and inline **bold**, `key caps` and [links](help:other-slug).
 */

export type HelpInline =
  | { type: "text"; text: string }
  | { type: "strong"; text: string }
  | { type: "key"; text: string }
  | { type: "link"; text: string; href: string };

export type HelpCalloutTone = "tip" | "note" | "warning";

export type HelpBlock =
  | { type: "heading"; level: 2 | 3; text: string; id: string }
  | { type: "paragraph"; inlines: HelpInline[] }
  | { type: "steps"; items: HelpInline[][] }
  | { type: "list"; items: HelpInline[][] }
  | { type: "callout"; tone: HelpCalloutTone; inlines: HelpInline[] }
  | { type: "image"; alt: string; src: string | null };

export interface HelpArticle {
  slug: string;
  title: string;
  category: string;
  summary: string;
  /** Place within its category, lowest first. */
  order: number;
  keywords: string[];
  blocks: HelpBlock[];
}

export class HelpArticleError extends Error {}

/** `lower-case-words` from a heading, for its anchor. */
export function helpSlug(text: string): string {
  return normalize(text)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Lower case, accents off (å → a), so "Övertid" finds "overtid" and back. */
export function normalize(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

const INLINE = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g;

/** Bold, key caps and links inside a line; everything else is text. */
export function parseInlines(line: string): HelpInline[] {
  const out: HelpInline[] = [];
  let last = 0;
  for (const m of line.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ type: "text", text: line.slice(last, at) });
    if (m[1] !== undefined) out.push({ type: "strong", text: m[1] });
    else if (m[2] !== undefined) out.push({ type: "key", text: m[2] });
    else out.push({ type: "link", text: m[3], href: m[4] });
    last = at + m[0].length;
  }
  if (last < line.length) out.push({ type: "text", text: line.slice(last) });
  return out;
}

const CALLOUT = /^(tip|note|warning):\s*/i;

/** The body's blocks, in order. Blank lines end a paragraph or a list. */
export function parseHelpBody(body: string): HelpBlock[] {
  const blocks: HelpBlock[] = [];
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  let paragraph: string[] = [];
  let list: { type: "steps" | "list"; items: string[] } | null = null;
  let callout: string[] | null = null;

  const flush = () => {
    if (paragraph.length) blocks.push({ type: "paragraph", inlines: parseInlines(paragraph.join(" ")) });
    paragraph = [];
    if (list) blocks.push({ type: list.type, items: list.items.map(parseInlines) });
    list = null;
    if (callout) {
      const text = callout.join(" ");
      const tone = (CALLOUT.exec(text)?.[1]?.toLowerCase() ?? "note") as HelpCalloutTone;
      blocks.push({ type: "callout", tone, inlines: parseInlines(text.replace(CALLOUT, "")) });
    }
    callout = null;
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    const heading = /^(#{2,3})\s+(.+)$/.exec(line);
    if (heading) {
      flush();
      const text = heading[2].trim();
      blocks.push({ type: "heading", level: heading[1].length as 2 | 3, text, id: helpSlug(text) });
      continue;
    }
    const image = /^!\[([^\]]*)\]\(([^)]*)\)$/.exec(line);
    if (image) {
      flush();
      blocks.push({ type: "image", alt: image[1].trim(), src: image[2].trim() || null });
      continue;
    }
    if (line.startsWith(">")) {
      if (!callout) flush();
      callout ??= [];
      callout.push(line.replace(/^>\s?/, ""));
      continue;
    }
    const step = /^\d+[.)]\s+(.+)$/.exec(line);
    const bullet = /^[-*]\s+(.+)$/.exec(line);
    if (step || bullet) {
      const type = step ? "steps" : "list";
      if (paragraph.length || callout || (list && list.type !== type)) flush();
      list ??= { type, items: [] };
      list.items.push((step ?? bullet)![1]);
      continue;
    }
    // A line under a list item carries on that item.
    if (list) {
      list.items[list.items.length - 1] += ` ${line}`;
      continue;
    }
    if (callout) {
      callout.push(line);
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return blocks;
}

/** One article file: its front matter and body. Throws `HelpArticleError` naming what is missing. */
export function parseHelpArticle(slug: string, source: string): HelpArticle {
  const text = source.replace(/\r\n?/g, "\n").replace(/^﻿/, "");
  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!fm) throw new HelpArticleError(`${slug}: no front matter`);
  const meta = new Map<string, string>();
  for (const line of fm[1].split("\n")) {
    const m = /^([a-z]+):\s*(.*)$/i.exec(line.trim());
    if (m) meta.set(m[1].toLowerCase(), m[2].trim());
  }
  const title = meta.get("title");
  const category = meta.get("category");
  if (!title) throw new HelpArticleError(`${slug}: no title`);
  if (!category) throw new HelpArticleError(`${slug}: no category`);
  const order = Number(meta.get("order") ?? "");
  return {
    slug,
    title,
    category,
    summary: meta.get("summary") ?? "",
    order: Number.isFinite(order) && meta.has("order") ? order : 100,
    keywords: (meta.get("keywords") ?? "")
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean),
    blocks: parseHelpBody(text.slice(fm[0].length)),
  };
}

/** A file path's slug: `./articles/import-a-game.md` → `import-a-game`. */
export function helpSlugFromPath(path: string): string {
  return path.replace(/^.*\//, "").replace(/\.md$/i, "");
}

/**
 * Every article from its file, sorted by category order then order and title. Unknown categories go last.
 * With `onSkip`, a file that isn't an article is left out and handed to it, so one bad file costs that
 * article and not the app; without it, it throws.
 */
export function loadHelpArticles(
  files: Record<string, string>,
  categoryOrder: readonly string[],
  onSkip?: (slug: string, error: HelpArticleError) => void,
): HelpArticle[] {
  const rank = (c: string) => {
    const i = categoryOrder.indexOf(c);
    return i === -1 ? categoryOrder.length : i;
  };
  return Object.entries(files)
    .flatMap(([path, source]) => {
      const slug = helpSlugFromPath(path);
      try {
        return [parseHelpArticle(slug, source)];
      } catch (e) {
        if (!onSkip || !(e instanceof HelpArticleError)) throw e;
        onSkip(slug, e);
        return [];
      }
    })
    .sort((a, b) => rank(a.category) - rank(b.category) || a.order - b.order || a.title.localeCompare(b.title));
}

// -- Text ---------------------------------------------------------------------

function inlineText(inlines: HelpInline[]): string {
  return inlines.map((i) => i.text).join("");
}

/** An article's readable text, block by block (headings included), for search and snippets. */
export function helpBlockTexts(article: HelpArticle): string[] {
  return article.blocks.flatMap((b): string[] => {
    switch (b.type) {
      case "heading":
        return [b.text];
      case "paragraph":
      case "callout":
        return [inlineText(b.inlines)];
      case "steps":
      case "list":
        return b.items.map(inlineText);
      case "image":
        return b.alt ? [b.alt] : [];
    }
  });
}

/** The headings an article has, for its "On this page" list. */
export function helpHeadings(article: HelpArticle): { id: string; text: string; level: 2 | 3 }[] {
  return article.blocks.flatMap((b) => (b.type === "heading" ? [{ id: b.id, text: b.text, level: b.level }] : []));
}

// -- Search -------------------------------------------------------------------

export interface HelpSearchResult {
  article: HelpArticle;
  score: number;
  /** A line from the article where the query was found (its summary when only the title matched). */
  snippet: string;
  /** The words in the article the query matched, for highlighting. */
  terms: string[];
}

/** A contraction's apostrophe, straight or curly: "can't" is the word `cant`, not `can` and `t`. */
const APOSTROPHE = /['’]/g;

function words(text: string): string[] {
  return normalize(text).replace(APOSTROPHE, "").match(/[a-z0-9]+/g) ?? [];
}

/** Edit distance, capped: anything over `max` is `max + 1`. */
export function boundedDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let twoBack: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      // Two letters swapped is one slip, not two ("improt").
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        cur[j] = Math.min(cur[j], twoBack[j - 2] + 1);
      }
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return max + 1;
    twoBack = prev;
    prev = cur;
  }
  return Math.min(prev[b.length], max + 1);
}

/** How well one query word matches one article word: 1 whole, less for a start, a part or a slip. */
function wordMatch(q: string, w: string): number {
  if (q === w) return 1;
  if (w.startsWith(q)) return q.length >= 2 ? 0.8 : 0;
  if (q.length >= 3 && w.includes(q)) return 0.5;
  if (q.length >= 4) {
    const allowed = q.length >= 8 ? 2 : 1;
    // A slip in a word typed whole, or in the part of a longer word typed so far.
    const whole = boundedDistance(q, w, allowed);
    const start = w.length > q.length ? boundedDistance(q, w.slice(0, q.length), allowed) : allowed + 1;
    if (Math.min(whole, start) <= allowed) return 0.45;
  }
  return 0;
}

const FIELD_WEIGHT = { title: 10, keywords: 6, summary: 3, body: 1 } as const;

interface Indexed {
  article: HelpArticle;
  title: string[];
  keywords: string[];
  summary: string[];
  body: string[];
  lines: string[];
}

export interface HelpIndex {
  entries: Indexed[];
}

/** The words of every article, worked out once for the search. */
export function buildHelpIndex(articles: readonly HelpArticle[]): HelpIndex {
  return {
    entries: articles.map((article) => {
      const lines = helpBlockTexts(article);
      return {
        article,
        title: words(article.title),
        keywords: article.keywords.flatMap(words),
        summary: words(article.summary),
        body: lines.flatMap(words),
        lines,
      };
    }),
  };
}

/** Words too common to say anything about what is wanted. */
const STOP = new Set([
  "a", "an", "the", "to", "i", "my", "how", "do", "does", "can", "of", "in", "on", "is", "are", "and", "for", "what", "where",
  "when", "why", "with", "it", "not", "dont", "cant", "wont", "doesnt", "didnt", "isnt",
]);

/** The query's words, the little ones (and single letters) dropped unless they are all there is. */
export function queryWords(query: string): string[] {
  const all = words(query);
  const kept = all.filter((w) => w.length > 1 && !STOP.has(w));
  return kept.length ? kept : all;
}

function bestIn(q: string, list: string[]): { score: number; word: string | null } {
  let score = 0;
  let word: string | null = null;
  for (const w of list) {
    const s = wordMatch(q, w);
    if (s > score) {
      score = s;
      word = w;
      if (s === 1) break;
    }
  }
  return { score, word };
}

function snippetFor(entry: Indexed, terms: string[]): string {
  const hit = entry.lines.find((line) => {
    const lw = words(line);
    return terms.some((t) => lw.includes(t));
  });
  const line = hit ?? entry.article.summary ?? "";
  return line.length > 160 ? `${line.slice(0, 157).trimEnd()}…` : line;
}

/**
 * The articles that answer a query, best first. Every word of the query has
 * to be found somewhere in an article (a slip of a letter or two allowed in
 * longer words), and where it is found counts: the title most, then the
 * keywords, the summary, the body.
 */
export function searchHelp(index: HelpIndex, query: string, limit = 20): HelpSearchResult[] {
  const qs = queryWords(query);
  if (!qs.length) return [];
  const results: HelpSearchResult[] = [];
  for (const entry of index.entries) {
    let total = 0;
    const terms = new Set<string>();
    let missed = false;
    for (const q of qs) {
      let best = 0;
      let rest = 0;
      for (const field of ["title", "keywords", "summary", "body"] as const) {
        const { score, word } = bestIn(q, entry[field]);
        if (score > 0 && word) {
          terms.add(word);
          const weighted = score * FIELD_WEIGHT[field];
          rest += Math.min(best, weighted);
          best = Math.max(best, weighted);
        }
      }
      if (best === 0) {
        missed = true;
        break;
      }
      // The best place it was found counts whole, the others a little, and a title that starts with it a little more:
      // "import" puts "Import a game" before "How many games you can import".
      const leads = entry.title.length > 0 ? 2 * wordMatch(q, entry.title[0]) : 0;
      total += best + rest * 0.15 + leads;
    }
    if (missed) continue;
    const termList = [...terms];
    results.push({ article: entry.article, score: total, snippet: snippetFor(entry, termList), terms: termList });
  }
  return results
    .sort((a, b) => b.score - a.score || a.article.title.localeCompare(b.article.title))
    .slice(0, limit);
}

/**
 * Parts of a text with the matched words marked, for drawing a result:
 * a word is marked when it is one of `terms` once accents and case are off.
 */
export function highlightParts(text: string, terms: readonly string[]): { text: string; match: boolean }[] {
  if (!terms.length) return [{ text, match: false }];
  const set = new Set(terms);
  const parts: { text: string; match: boolean }[] = [];
  // A contraction is one word, as `words` reads it.
  const re = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu;
  let last = 0;
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0;
    if (!set.has(normalize(m[0]).replace(APOSTROPHE, ""))) continue;
    if (at > last) parts.push({ text: text.slice(last, at), match: false });
    parts.push({ text: m[0], match: true });
    last = at + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), match: false });
  return parts.length ? parts : [{ text, match: false }];
}

/** The other articles in the same category, up to `limit`: "Related articles". */
export function relatedHelpArticles(articles: readonly HelpArticle[], article: HelpArticle, limit = 3): HelpArticle[] {
  const same = articles.filter((a) => a.category === article.category && a.slug !== article.slug);
  return same.slice(0, limit);
}
