import {
  buildHelpIndex,
  loadHelpArticles,
  type HelpArticle,
  type HelpIndex,
} from "@scoutable/shared/lib/help-center";
import { HELP_CATEGORY_ORDER } from "./categories";

/**
 * The help articles, bundled with the app: every `articles/*.md` file read at
 * build time, so Help works offline and an article ships with the release
 * that has the feature it describes. Screenshots sit in `images/` and an
 * article names them by file name.
 */
const files = import.meta.glob("./articles/*.md", { query: "?raw", import: "default", eager: true }) as Record<
  string,
  string
>;

const imageUrls = import.meta.glob("./images/*.{png,jpg,jpeg,webp,gif}", {
  query: "?url",
  import: "default",
  eager: true,
}) as Record<string, string>;

export const HELP_ARTICLES: readonly HelpArticle[] = loadHelpArticles(files, HELP_CATEGORY_ORDER);

let index: HelpIndex | null = null;

/** The search index, built the first time Help is searched. */
export function helpIndex(): HelpIndex {
  index ??= buildHelpIndex(HELP_ARTICLES);
  return index;
}

export function helpArticle(slug: string): HelpArticle | undefined {
  return HELP_ARTICLES.find((a) => a.slug === slug);
}

export function helpArticlesIn(category: string): HelpArticle[] {
  return HELP_ARTICLES.filter((a) => a.category === category);
}

/** A screenshot's URL by the file name an article gives, or null when the file isn't there (yet). */
export function helpImageUrl(src: string): string | null {
  if (/^https?:\/\//.test(src)) return src;
  return imageUrls[`./images/${src.replace(/^\.?\/?(images\/)?/, "")}`] ?? null;
}
