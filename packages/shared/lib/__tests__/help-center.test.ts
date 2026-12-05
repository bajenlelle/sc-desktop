import { describe, expect, it } from "vitest";
import {
  boundedDistance,
  buildHelpIndex,
  helpHeadings,
  helpSlug,
  helpSlugFromPath,
  highlightParts,
  loadHelpArticles,
  parseHelpArticle,
  parseHelpBody,
  parseInlines,
  queryWords,
  relatedHelpArticles,
  searchHelp,
  HelpArticleError,
} from "../help-center";

const article = (fm: string, body = "Body.") => `---\n${fm}\n---\n${body}\n`;

describe("parseInlines", () => {
  it("reads bold, key caps and links between text", () => {
    expect(parseInlines("Press **Import game**, then `⌘K` or see [syncing](help:sync-video).")).toEqual([
      { type: "text", text: "Press " },
      { type: "strong", text: "Import game" },
      { type: "text", text: ", then " },
      { type: "key", text: "⌘K" },
      { type: "text", text: " or see " },
      { type: "link", text: "syncing", href: "help:sync-video" },
      { type: "text", text: "." },
    ]);
  });

  it("leaves plain text alone", () => {
    expect(parseInlines("Just words")).toEqual([{ type: "text", text: "Just words" }]);
  });
});

describe("parseHelpBody", () => {
  it("reads headings, paragraphs, steps, bullets, callouts and images", () => {
    const blocks = parseHelpBody(
      [
        "Intro line one",
        "and line two.",
        "",
        "## Before you start",
        "1. Open **Games**.",
        "2. Click **Import game**.",
        "   It opens the import page.",
        "",
        "- One",
        "- Two",
        "",
        "> Tip: Use `⌥1` to label.",
        "",
        "![The import page]()",
        "![Done](done.png)",
        "### Small heading",
      ].join("\n"),
    );
    expect(blocks.map((b) => b.type)).toEqual([
      "paragraph",
      "heading",
      "steps",
      "list",
      "callout",
      "image",
      "image",
      "heading",
    ]);
    expect(blocks[0]).toEqual({ type: "paragraph", inlines: [{ type: "text", text: "Intro line one and line two." }] });
    expect(blocks[1]).toEqual({ type: "heading", level: 2, text: "Before you start", id: "before-you-start" });
    const steps = blocks[2];
    expect(steps.type === "steps" && steps.items.length).toBe(2);
    expect(steps.type === "steps" && steps.items[1].at(-1)).toEqual({
      type: "text",
      text: ". It opens the import page.",
    });
    const callout = blocks[4];
    expect(callout).toEqual({
      type: "callout",
      tone: "tip",
      inlines: [
        { type: "text", text: "Use " },
        { type: "key", text: "⌥1" },
        { type: "text", text: " to label." },
      ],
    });
    expect(blocks[5]).toEqual({ type: "image", alt: "The import page", src: null });
    expect(blocks[6]).toEqual({ type: "image", alt: "Done", src: "done.png" });
    expect(blocks[7]).toMatchObject({ type: "heading", level: 3 });
  });

  it("starts a new list when steps turn into bullets", () => {
    const blocks = parseHelpBody("1. a\n- b");
    expect(blocks.map((b) => b.type)).toEqual(["steps", "list"]);
  });

  it("reads a callout without a tone word as a note", () => {
    expect(parseHelpBody("> Just so you know.")[0]).toMatchObject({ type: "callout", tone: "note" });
    expect(parseHelpBody("> Warning: careful")[0]).toMatchObject({ type: "callout", tone: "warning" });
  });

  it("joins a callout's lines", () => {
    const [c] = parseHelpBody("> Note: one\n> two");
    expect(c).toEqual({ type: "callout", tone: "note", inlines: [{ type: "text", text: "one two" }] });
  });
});

describe("parseHelpArticle", () => {
  it("reads the front matter", () => {
    const a = parseHelpArticle(
      "import-a-game",
      article("title: Import a game\ncategory: importing\nsummary: Pick it.\norder: 2\nkeywords: upload, add game ,"),
    );
    expect(a).toMatchObject({
      slug: "import-a-game",
      title: "Import a game",
      category: "importing",
      summary: "Pick it.",
      order: 2,
      keywords: ["upload", "add game"],
    });
    expect(a.blocks).toHaveLength(1);
  });

  it("puts an article without an order last in its category", () => {
    expect(parseHelpArticle("x", article("title: X\ncategory: c")).order).toBe(100);
  });

  it("refuses a file without front matter, title or category", () => {
    expect(() => parseHelpArticle("x", "# Hi")).toThrow(HelpArticleError);
    expect(() => parseHelpArticle("x", article("category: c"))).toThrow(/no title/);
    expect(() => parseHelpArticle("x", article("title: X"))).toThrow(/no category/);
  });

  it("takes Windows line ends", () => {
    expect(parseHelpArticle("x", "---\r\ntitle: X\r\ncategory: c\r\n---\r\nHi\r\n").title).toBe("X");
  });
});

describe("loadHelpArticles", () => {
  it("names each by its file and sorts by category, then order, then title", () => {
    const list = loadHelpArticles(
      {
        "./articles/b.md": article("title: B\ncategory: two\norder: 1"),
        "./articles/a.md": article("title: A\ncategory: one\norder: 2"),
        "./articles/c.md": article("title: C\ncategory: one\norder: 1"),
        "./articles/z.md": article("title: Z\ncategory: unknown"),
      },
      ["one", "two"],
    );
    expect(list.map((a) => a.slug)).toEqual(["c", "a", "b", "z"]);
  });

  it("leaves out an article it can't read and says which, so one bad file can't stop the app", () => {
    const skipped: string[] = [];
    const list = loadHelpArticles(
      {
        "./articles/good.md": article("title: Good\ncategory: one"),
        "./articles/no-category.md": article("title: Lost"),
        "./articles/no-front-matter.md": "# Just a body",
      },
      ["one"],
      (slug, error) => skipped.push(`${slug}: ${error instanceof HelpArticleError}`),
    );
    expect(list.map((a) => a.slug)).toEqual(["good"]);
    expect(skipped.sort()).toEqual(["no-category: true", "no-front-matter: true"]);
  });

  it("still throws without anyone to tell", () => {
    expect(() => loadHelpArticles({ "./articles/bad.md": "# Just a body" }, [])).toThrow(HelpArticleError);
  });
});

describe("helpers", () => {
  it("slugs headings without accents", () => {
    expect(helpSlug("Sync — när tip-off saknas?")).toBe("sync-nar-tip-off-saknas");
    expect(helpSlugFromPath("./articles/share-a-playlist.md")).toBe("share-a-playlist");
  });

  it("lists headings", () => {
    const a = parseHelpArticle("x", article("title: X\ncategory: c", "## One\ntext\n### Two"));
    expect(helpHeadings(a)).toEqual([
      { id: "one", text: "One", level: 2 },
      { id: "two", text: "Two", level: 3 },
    ]);
  });

  it("counts a swap of two letters as one slip", () => {
    expect(boundedDistance("improt", "import", 1)).toBe(1);
    expect(boundedDistance("playlst", "playlist", 1)).toBe(1);
    expect(boundedDistance("abc", "xyz", 1)).toBe(2);
  });

  it("drops little words unless nothing else is left", () => {
    expect(queryWords("How do I import a game?")).toEqual(["import", "game"]);
    expect(queryWords("how to")).toEqual(["how", "to"]);
  });

  it("reads a contraction as one word, and drops it with the question words", () => {
    expect(queryWords("Why can't I import?")).toEqual(["import"]);
    expect(queryWords("won’t export")).toEqual(["export"]);
    expect(queryWords("video doesn't play")).toEqual(["video", "play"]);
  });

  it("drops a single letter unless it is all there is", () => {
    expect(queryWords("export s")).toEqual(["export"]);
    expect(queryWords("x")).toEqual(["x"]);
  });
});

const ARTICLES = loadHelpArticles(
  {
    "./import-a-game.md": article(
      "title: Import a game\ncategory: importing\nsummary: Pick the game, link your video, set the tip-off.\nkeywords: upload, recording",
      "1. Click **Import game** in the sidebar.\n2. Choose the recording.",
    ),
    "./sync-video.md": article(
      "title: Sync the video with the plays\ncategory: importing\nsummary: When clips start too early or too late.",
      "Set the tip-off again in **Details**. Plays move with it.",
    ),
    "./share-a-playlist.md": article(
      "title: Share a playlist with your team\ncategory: sharing\nsummary: Players watch it on their phones.",
      "Click **Share** in the playlist's toolbar.",
    ),
    "./export.md": article(
      "title: Export a playlist as a video\ncategory: sharing\nsummary: Save an MP4 to your computer.\nkeywords: mp4, download",
      "Click **Export**.",
    ),
  },
  ["importing", "sharing"],
);
const INDEX = buildHelpIndex(ARTICLES);
const slugs = (q: string) => searchHelp(INDEX, q).map((r) => r.article.slug);

describe("searchHelp", () => {
  it("puts a title match first", () => {
    expect(slugs("import")[0]).toBe("import-a-game");
  });

  it("puts a title that starts with the word before one that ends with it", () => {
    const list = loadHelpArticles(
      {
        "./plans.md": article("title: How many games you can import\ncategory: a"),
        "./import.md": article("title: Import a game\ncategory: a"),
      },
      ["a"],
    );
    expect(searchHelp(buildHelpIndex(list), "how do I import").map((r) => r.article.slug)).toEqual(["import", "plans"]);
  });

  it("finds by keyword", () => {
    expect(slugs("mp4")).toEqual(["export"]);
    expect(slugs("upload")).toEqual(["import-a-game"]);
  });

  it("finds a word as it is being typed", () => {
    expect(slugs("playl")).toEqual(expect.arrayContaining(["share-a-playlist", "export"]));
  });

  it("forgives a slip", () => {
    expect(slugs("improt")[0]).toBe("import-a-game");
    expect(slugs("how do I improt")[0]).toBe("import-a-game");
    expect(slugs("shaer")[0]).toBe("share-a-playlist");
  });

  it("needs every word of the query", () => {
    expect(slugs("share team")).toEqual(["share-a-playlist"]);
    expect(slugs("share basketball")).toEqual([]);
  });

  it("ignores how the question is asked", () => {
    expect(slugs("How do I sync my video?")[0]).toBe("sync-video");
  });

  it("answers a question asked with a contraction or a why", () => {
    expect(slugs("can't import")[0]).toBe("import-a-game");
    expect(slugs("won't export")[0]).toBe("export");
    expect(slugs("why do clips start too early")[0]).toBe("sync-video");
  });

  it("finds a contraction the article has", () => {
    const list = loadHelpArticles({ "./a.md": article("title: Odd clips\ncategory: a", "When the clips don't line up, set the tip-off.") }, ["a"]);
    expect(searchHelp(buildHelpIndex(list), "dont line up").map((r) => r.article.slug)).toEqual(["a"]);
  });

  it("returns nothing for an empty query", () => {
    expect(searchHelp(INDEX, "   ")).toEqual([]);
  });

  it("gives the line where the word was found and the words to mark", () => {
    const [r] = searchHelp(INDEX, "details");
    expect(r.article.slug).toBe("sync-video");
    expect(r.snippet).toBe("Set the tip-off again in Details. Plays move with it.");
    expect(r.terms).toEqual(["details"]);
  });

  it("takes the body's line over the title for the snippet", () => {
    const [r] = searchHelp(INDEX, "export");
    expect(r.article.slug).toBe("export");
    expect(r.snippet).toBe("Click Export.");
  });

  it("falls back to the summary when the body doesn't have the word", () => {
    const [r] = searchHelp(INDEX, "mp4");
    expect(r.snippet).toBe("Save an MP4 to your computer.");
  });
});

describe("highlightParts", () => {
  it("marks the matched words whatever their case or accents", () => {
    expect(highlightParts("Set the Tip-off in Details", ["details", "tip"])).toEqual([
      { text: "Set the ", match: false },
      { text: "Tip", match: true },
      { text: "-off in ", match: false },
      { text: "Details", match: true },
    ]);
    expect(highlightParts("Övertid", ["overtid"])).toEqual([{ text: "Övertid", match: true }]);
  });

  it("marks a contraction whole", () => {
    expect(highlightParts("Clips don't line up", ["dont"])).toEqual([
      { text: "Clips ", match: false },
      { text: "don't", match: true },
      { text: " line up", match: false },
    ]);
    expect(highlightParts("It won’t export", ["wont"])[1]).toEqual({ text: "won’t", match: true });
  });

  it("returns the text whole with nothing to mark", () => {
    expect(highlightParts("abc", [])).toEqual([{ text: "abc", match: false }]);
  });
});

describe("relatedHelpArticles", () => {
  it("lists the rest of the category", () => {
    const share = ARTICLES.find((a) => a.slug === "share-a-playlist")!;
    expect(relatedHelpArticles(ARTICLES, share).map((a) => a.slug)).toEqual(["export"]);
  });
});
