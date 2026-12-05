import {
  buildHelpIndex,
  loadHelpArticles,
  type HelpArticle,
  type HelpIndex,
} from "@scoutable/shared/lib/help-center";
import { Sentry } from "@/lib/sentry";
import { HELP_CATEGORIES, HELP_CATEGORY_ORDER, type HelpCategory } from "./categories";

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

// Read when the app starts (App.tsx imports Help), so an article that doesn't parse is left out and
// reported rather than thrown; packages/shared's help-articles-files test catches one before a release.
export const HELP_ARTICLES: readonly HelpArticle[] = loadHelpArticles(files, HELP_CATEGORY_ORDER, (slug, error) => {
  console.error(`Help article ${slug} left out:`, error);
  Sentry.captureException(error, { tags: { help_article: slug } });
});

/** Help as one reader sees it: the topics open to them, and only those topics' articles. */
export interface HelpLibrary {
  categories: readonly HelpCategory[];
  articles: readonly HelpArticle[];
  /** The search index, built the first time Help is searched. */
  index(): HelpIndex;
  category(id: string): HelpCategory | undefined;
  article(slug: string): HelpArticle | undefined;
  articlesIn(category: string): HelpArticle[];
}

function library(franchise: boolean): HelpLibrary {
  const categories = HELP_CATEGORIES.filter((c) => franchise || !c.franchiseOnly);
  const ids = new Set(categories.map((c) => c.id));
  const articles = HELP_ARTICLES.filter((a) => ids.has(a.category));
  let index: HelpIndex | null = null;
  return {
    categories,
    articles,
    index: () => (index ??= buildHelpIndex(articles)),
    category: (id) => categories.find((c) => c.id === id),
    article: (slug) => articles.find((a) => a.slug === slug),
    articlesIn: (category) => articles.filter((a) => a.category === category),
  };
}

const STANDARD = library(false);
const FRANCHISE = library(true);

/** Sharing with players needs a club on Franchise, so only its coaches get the Franchise topic. */
export function helpLibrary(franchise: boolean): HelpLibrary {
  return franchise ? FRANCHISE : STANDARD;
}

/** A screenshot's URL by the file name an article gives, or null when the file isn't there (yet). */
export function helpImageUrl(src: string): string | null {
  if (/^https?:\/\//.test(src)) return src;
  return imageUrls[`./images/${src.replace(/^\.?\/?(images\/)?/, "")}`] ?? null;
}
