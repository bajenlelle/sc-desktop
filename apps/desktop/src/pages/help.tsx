import * as React from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ChevronRight, LifeBuoy, MessageSquarePlus, Search, SearchX } from "lucide-react";
import {
  highlightParts,
  relatedHelpArticles,
  searchHelp,
  type HelpArticle,
  type HelpSearchResult,
} from "@scoutable/shared/lib/help-center";
import { Page, PageContent } from "@/components/shell/page";
import { Toolbar } from "@/components/shell/toolbar";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { GroupedList, GroupHeader, GroupRow } from "@/components/ui/group";
import { SearchField } from "@/components/ui/search-field";
import { EmptyState } from "@/components/empty-state";
import { HelpArticleBody } from "@/components/help/help-article-body";
import { helpLibrary } from "@/help";
import { POPULAR_HELP_ARTICLES, type HelpCategory } from "@/help/categories";
import { useAuth } from "@/lib/auth-context";
import { isStaffRole } from "@scoutable/shared/lib/orgs";
import { IS_MACOS } from "@/lib/platform";
import { cn } from "@/lib/utils";

/**
 * The help center (`/help`): guides to the desktop app, bundled with it
 * (`src/help`). Three views on one page:
 *
 * - **Home** (`/help`): "How can we help?" over a large search field, the
 *   topics as cards, and the most asked-for articles. Typing turns the cards
 *   into results as each letter lands (`?q=` keeps the query for Back).
 * - **A topic** (`/help/c/:category`): its articles in order.
 * - **An article** (`/help/:slug`): the topics down the side, the article,
 *   then related articles and the way to ask us.
 *
 * Search is over the articles only (no AI), typo-tolerant, and every word
 * typed has to be found (`packages/shared/lib/help-center.ts`). ⌘F (Ctrl+F)
 * goes to the search field from anywhere on the page.
 */
export function HelpPage() {
  const { slug, category } = useParams();
  if (category) return <TopicView categoryId={category} />;
  if (slug) return <ArticleView slug={slug} />;
  return <HomeView />;
}

// -- Shared pieces ------------------------------------------------------------

/** The topics and articles for this user: a coach in any Franchise club also gets Franchise, whichever space is open. */
function useHelp() {
  const { myOrgs } = useAuth();
  return helpLibrary(myOrgs.some((o) => !o.isPersonal && o.planTier === "franchise" && isStaffRole(o.role)));
}

const BACK_TO_HELP = { label: "Help", path: "/help" };

/** ⌘F (Ctrl+F) focuses the page's search field, as Find does in a Mac app. */
function useFindShortcut(ref: React.RefObject<HTMLInputElement | null>) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "f" || e.shiftKey || e.altKey) return;
      if (!(IS_MACOS ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return;
      e.preventDefault();
      ref.current?.focus();
      ref.current?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ref]);
}

const FIND_KEY = IS_MACOS ? "⌘F" : "Ctrl F";

/** The toolbar's search on a topic or an article: typing takes the query to the Help home's results. */
function ToolbarSearch() {
  const navigate = useNavigate();
  const ref = React.useRef<HTMLInputElement>(null);
  useFindShortcut(ref);
  return (
    <SearchField
      ref={ref}
      className="w-56"
      placeholder="Search help"
      aria-label="Search help"
      onChange={(e) => {
        const q = e.currentTarget.value;
        if (q.trim()) navigate(`/help?q=${encodeURIComponent(q)}`);
      }}
    />
  );
}

function openFeedback() {
  // The user menu owns the dialog (components/shell/user-menu.tsx), as for Help › Send Feedback….
  window.dispatchEvent(new CustomEvent("menu-send-feedback"));
}

function StillNeedHelp() {
  return (
    <div className="flex items-center gap-4 rounded-window bg-card px-5 py-4 ring-1 ring-separator">
      <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
        <LifeBuoy className="size-4" aria-hidden />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-headline text-foreground">Still need help?</p>
        <p className="text-callout text-muted-foreground">Tell us what you were trying to do. We read every message.</p>
      </div>
      <Button variant="secondary" size="sm" onClick={openFeedback}>
        <MessageSquarePlus />
        Send feedback
      </Button>
    </div>
  );
}

function articleCount(n: number) {
  return `${n} ${n === 1 ? "article" : "articles"}`;
}

function Highlighted({ text, terms }: { text: string; terms: string[] }) {
  return (
    <>
      {highlightParts(text, terms).map((part, i) =>
        part.match ? (
          <mark key={i} className="rounded-[3px] bg-selection/25 px-px text-inherit">
            {part.text}
          </mark>
        ) : (
          <React.Fragment key={i}>{part.text}</React.Fragment>
        ),
      )}
    </>
  );
}

// -- Home ---------------------------------------------------------------------

function HomeView() {
  const help = useHelp();
  const [params, setParams] = useSearchParams();
  const query = params.get("q") ?? "";
  const inputRef = React.useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const [active, setActive] = React.useState(0);
  useFindShortcut(inputRef);

  const results = React.useMemo(() => (query.trim() ? searchHelp(help.index(), query) : []), [help, query]);
  const searching = query.trim().length > 0;

  // Typing starts over at the best result.
  React.useEffect(() => setActive(0), [query]);

  // Opening Help puts the caret in the field, after what was typed in a topic's or article's toolbar.
  React.useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    const end = el.value.length;
    el.setSelectionRange(end, end);
  }, []);

  const setQuery = (q: string) => {
    setParams(q ? { q } : {}, { replace: true });
  };

  const open = (r: HelpSearchResult | undefined) => {
    if (r) navigate(`/help/${r.article.slug}`);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape" && query) {
      e.preventDefault();
      setQuery("");
    } else if (e.key === "ArrowDown" && results.length) {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === "ArrowUp" && results.length) {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      open(results[active]);
    }
  };

  const popular = POPULAR_HELP_ARTICLES.map(help.article).filter((a): a is HelpArticle => !!a);

  return (
    <Page>
      <Toolbar title="Help" />
      <PageContent width="medium" scrollSlot="help-home">
        <div className="flex flex-col items-center pt-8 pb-6 text-center">
          <h1 className="text-large-title text-foreground">How can we help?</h1>
          <p className="mt-2 text-body text-muted-foreground">Search the guides, or pick a topic below.</p>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input
            ref={inputRef}
            type="search"
            role="combobox"
            aria-expanded={searching}
            aria-controls="help-results"
            aria-activedescendant={searching && results[active] ? `help-result-${results[active].article.slug}` : undefined}
            aria-label="Search help"
            placeholder="Search for import, sync, labels…"
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={onKeyDown}
            autoComplete="off"
            spellCheck={false}
            className="h-12 w-full rounded-window bg-card pr-16 pl-12 text-body text-foreground shadow-sm ring-1 ring-separator outline-none transition-[box-shadow] duration-150 placeholder:text-muted-foreground focus:ring-2 focus:ring-selection [&::-webkit-search-cancel-button]:appearance-none"
          />
          <Kbd aria-hidden className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2">
            {FIND_KEY}
          </Kbd>
        </div>

        <div className="mt-8">
          {searching ? (
            <SearchResults
              query={query}
              results={results}
              active={active}
              onHover={setActive}
              onOpen={open}
              popular={popular}
            />
          ) : (
            <div className="flex flex-col gap-10">
              <section aria-label="Topics" className="grid grid-cols-2 gap-3 xl:grid-cols-3">
                {help.categories.map((c) => (
                  <TopicCard key={c.id} category={c} />
                ))}
              </section>

              {popular.length > 0 && (
                <section>
                  <GroupHeader title="Popular articles" />
                  <ArticleList articles={popular} showCategory />
                </section>
              )}

              <StillNeedHelp />
            </div>
          )}
        </div>
      </PageContent>
    </Page>
  );
}

function TopicCard({ category }: { category: HelpCategory }) {
  const help = useHelp();
  const n = help.articlesIn(category.id).length;
  const Icon = category.icon;
  return (
    <Link
      to={`/help/c/${category.id}`}
      className="group flex flex-col gap-3 rounded-window bg-card p-4 ring-1 ring-separator outline-none transition-[background-color,box-shadow,transform] duration-150 hover:bg-fill-1 active:scale-[0.99] focus-visible:ring-2 focus-visible:ring-selection"
    >
      <span className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <Icon className="size-[18px]" />
      </span>
      <span className="flex flex-col gap-0.5">
        <span className="text-headline text-foreground">{category.title}</span>
        <span className="text-callout text-muted-foreground">{category.description}</span>
      </span>
      <span className="mt-auto text-footnote text-muted-foreground">{n > 0 ? articleCount(n) : "Coming soon"}</span>
    </Link>
  );
}

function ArticleList({ articles, showCategory }: { articles: HelpArticle[]; showCategory?: boolean }) {
  const help = useHelp();
  const navigate = useNavigate();
  return (
    <GroupedList>
      {articles.map((a) => (
        <GroupRow
          key={a.slug}
          label={a.title}
          description={showCategory ? help.category(a.category)?.title : a.summary || undefined}
          chevron
          onClick={() => navigate(`/help/${a.slug}`)}
        />
      ))}
    </GroupedList>
  );
}

function SearchResults({
  query,
  results,
  active,
  onHover,
  onOpen,
  popular,
}: {
  query: string;
  results: HelpSearchResult[];
  active: number;
  onHover: (i: number) => void;
  onOpen: (r: HelpSearchResult) => void;
  popular: HelpArticle[];
}) {
  const help = useHelp();
  const activeRef = React.useRef<HTMLLIElement>(null);
  React.useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [active]);

  if (!results.length) {
    return (
      <div className="flex flex-col gap-8">
        <EmptyState
          icon={<SearchX />}
          title={`No articles match “${query.trim()}”`}
          body="Try another word, like the name of a button. Or start from one of these."
        />
        {popular.length > 0 && <ArticleList articles={popular} showCategory />}
        <StillNeedHelp />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <section>
        <GroupHeader title={results.length === 1 ? "1 article" : `${results.length} articles`} />
        <ul id="help-results" role="listbox" aria-label="Results" className="divide-y divide-separator overflow-hidden rounded-window bg-card ring-1 ring-separator">
          {results.map((r, i) => {
            const category = help.category(r.article.category);
            const selected = i === active;
            return (
              <li
                key={r.article.slug}
                id={`help-result-${r.article.slug}`}
                ref={selected ? activeRef : undefined}
                role="option"
                aria-selected={selected}
                onMouseMove={() => onHover(i)}
                onClick={() => onOpen(r)}
                className={cn(
                  "flex cursor-default items-start gap-3 px-4 py-3 transition-colors duration-75",
                  selected ? "bg-row-selected" : "hover:bg-fill-1",
                )}
              >
                {category && (
                  <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                    <category.icon className="size-3.5" />
                  </span>
                )}
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-sm font-medium text-foreground">
                    <Highlighted text={r.article.title} terms={r.terms} />
                  </span>
                  {r.snippet && (
                    <span className="line-clamp-2 text-callout text-muted-foreground">
                      <Highlighted text={r.snippet} terms={r.terms} />
                    </span>
                  )}
                  {category && <span className="text-footnote text-muted-foreground/80">{category.title}</span>}
                </span>
                <ChevronRight className="mt-1 size-4 shrink-0 text-muted-foreground/60" aria-hidden />
              </li>
            );
          })}
        </ul>
        <p className="px-1 pt-2 text-subheadline text-muted-foreground">
          <Kbd>↑</Kbd> <Kbd>↓</Kbd> to move, <Kbd>↩</Kbd> to open, <Kbd>esc</Kbd> to clear
        </p>
      </section>
      <StillNeedHelp />
    </div>
  );
}

// -- Topic and article --------------------------------------------------------

/** The topics down the side of a topic or an article, the current one open to its articles. */
function HelpNav({ categoryId, slug }: { categoryId: string; slug?: string }) {
  const help = useHelp();
  return (
    <nav aria-label="Help topics" className="sticky top-[calc(var(--toolbar-height)+0.75rem)] hidden w-52 shrink-0 flex-col gap-0.5 self-start lg:flex">
      <Link
        to="/help"
        className="mb-2 flex h-7 items-center gap-2 rounded-md px-2 text-sm font-medium text-muted-foreground outline-none hover:bg-fill-1 hover:text-foreground focus-visible:ring-2 focus-visible:ring-selection"
      >
        <LifeBuoy className="size-4 text-primary" />
        All topics
      </Link>
      {help.categories.map((c) => {
        const open = c.id === categoryId;
        const articles = open ? help.articlesIn(c.id) : [];
        return (
          <div key={c.id} className="flex flex-col">
            <Link
              to={`/help/c/${c.id}`}
              aria-current={open && !slug ? "page" : undefined}
              className={cn(
                "flex h-7 items-center gap-2 rounded-md px-2 text-sm outline-none transition-colors duration-100 focus-visible:ring-2 focus-visible:ring-selection",
                open ? "font-medium text-foreground" : "text-foreground/80 hover:bg-fill-1",
                open && !slug && "bg-row-selected",
              )}
            >
              <c.icon className={cn("size-4 shrink-0", open ? "text-primary" : "text-muted-foreground")} />
              <span className="truncate">{c.title}</span>
            </Link>
            {articles.length > 0 && (
              <div className="my-0.5 ml-[15px] flex flex-col gap-0.5 border-l border-separator pl-2">
                {articles.map((a) => (
                  <Link
                    key={a.slug}
                    to={`/help/${a.slug}`}
                    aria-current={a.slug === slug ? "page" : undefined}
                    className={cn(
                      "rounded-md px-2 py-1 text-callout leading-snug outline-none transition-colors duration-100 focus-visible:ring-2 focus-visible:ring-selection",
                      a.slug === slug ? "bg-row-selected text-foreground" : "text-muted-foreground hover:bg-fill-1 hover:text-foreground",
                    )}
                  >
                    {a.title}
                  </Link>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}

function Breadcrumb({ category }: { category?: HelpCategory }) {
  return (
    <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-subheadline text-muted-foreground">
      <Link to="/help" className="hover:text-foreground">
        Help
      </Link>
      {category && (
        <>
          <ChevronRight className="size-3.5 opacity-60" aria-hidden />
          <Link to={`/help/c/${category.id}`} className="hover:text-foreground">
            {category.title}
          </Link>
        </>
      )}
    </nav>
  );
}

function TopicView({ categoryId }: { categoryId: string }) {
  const help = useHelp();
  const category = help.category(categoryId);
  const articles = help.articlesIn(categoryId);
  return (
    <Page>
      <Toolbar title={category?.title ?? "Help"} back={BACK_TO_HELP} search={<ToolbarSearch />} />
      <PageContent width="wide" scrollSlot={`help-topic-${categoryId}`}>
        <div className="flex gap-10">
          <HelpNav categoryId={categoryId} />
          <div className="flex min-w-0 max-w-2xl flex-1 flex-col gap-6">
            {category ? (
              <>
                <div className="flex flex-col gap-3 pt-2">
                  <Breadcrumb />
                  <div className="flex items-center gap-3">
                    <span className="flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <category.icon className="size-5" />
                    </span>
                    <div>
                      <h1 className="text-title-1 text-foreground">{category.title}</h1>
                      <p className="text-body text-muted-foreground">{category.description}</p>
                    </div>
                  </div>
                </div>
                {articles.length ? (
                  <ArticleList articles={articles} />
                ) : (
                  <EmptyState
                    icon={<LifeBuoy />}
                    title="Articles on the way"
                    body="We're still writing the guides for this topic. Ask us in the meantime."
                    action={
                      <Button variant="secondary" size="sm" onClick={openFeedback}>
                        Send feedback
                      </Button>
                    }
                  />
                )}
                {articles.length > 0 && <StillNeedHelp />}
              </>
            ) : (
              <NotFound />
            )}
          </div>
        </div>
      </PageContent>
    </Page>
  );
}

function ArticleView({ slug }: { slug: string }) {
  const help = useHelp();
  const article = help.article(slug);
  const category = article ? help.category(article.category) : undefined;
  const related = article ? relatedHelpArticles(help.articles, article) : [];
  return (
    <Page>
      <Toolbar title={category?.title ?? "Help"} back={BACK_TO_HELP} search={<ToolbarSearch />} />
      <PageContent width="wide" scrollSlot={`help-article-${slug}`}>
        <div className="flex gap-10">
          <HelpNav categoryId={article?.category ?? ""} slug={slug} />
          <article className="flex min-w-0 max-w-2xl flex-1 flex-col gap-6">
            {article ? (
              <>
                <header className="flex flex-col gap-2 pt-2">
                  <Breadcrumb category={category} />
                  <h1 className="text-title-1 text-foreground">{article.title}</h1>
                  {article.summary && <p className="text-body text-muted-foreground">{article.summary}</p>}
                </header>
                <HelpArticleBody blocks={article.blocks} />
                {related.length > 0 && (
                  <section className="mt-4">
                    <GroupHeader title="Related articles" />
                    <ArticleList articles={related} />
                  </section>
                )}
                <StillNeedHelp />
              </>
            ) : (
              <NotFound />
            )}
          </article>
        </div>
      </PageContent>
    </Page>
  );
}

function NotFound() {
  const navigate = useNavigate();
  return (
    <EmptyState
      icon={<SearchX />}
      title="This article isn't here"
      body="It may have moved. Search Help or start from the topics."
      action={
        <Button variant="secondary" size="sm" onClick={() => navigate("/help")}>
          Go to Help
        </Button>
      }
    />
  );
}
