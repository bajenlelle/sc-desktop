/**
 * The scouting report, as the page draws it. A server component: the markup
 * is the report, and the few interactive parts (playing a clip, the jump bar,
 * Save as PDF, the printed QR, the footer link) are the client components next
 * to it.
 *
 * One scrolling page: the summary, then the coach's sections in their order
 * (lib/scouting-report.ts built them from the draft): Keys, the players to
 * stop, Their actions, How they play, Their games and sections the coach
 * named; a report from before sections has its Team section and players.
 * A chip for each in the jump bar. A section with clips has Play all, which
 * opens its player above its clips (section-player.tsx). It follows the
 * viewer's system theme on screen and prints light. Every report ends with the
 * "Made with Scoutable" mark, on screen and in the saved PDF.
 *
 * The same document is the app's reader (/reports/[id]), `embedded` in the
 * app's page: no page frame of its own, and the app's toolbar names it.
 */
import type { ReactNode } from "react";
import type { PublicCopy } from "@/lib/i18n/messages/public";
import { cn } from "@/lib/utils";
import { playerPhotoSources } from "@scoutable/shared/lib/player-photos";
import {
  JUMP_BAR_MIN_SECTIONS,
  reportJumpItems,
  type ReportBlock,
  type ReportClip,
  type ReportGamesBlock,
  type ReportProfileBlock,
  type ReportSection,
  type ReportStats,
  type ScoutingReport,
} from "@scoutable/shared/lib/scouting-report";
import { sectionClips } from "@scoutable/shared/lib/scouting-report-inbox";
import { ClipTile } from "./clip-tile";
import { FooterMark, JumpBar, PrintQr, SaveAsPdf, type JumpItem } from "./report-chrome";
import { PlayAllButton, SectionPlayer, type NextSection } from "./section-player";

type ReportCopy = PublicCopy["report"];

/** A section's heading: the kind names it, or the coach did. */
function sectionTitle(section: ReportSection, t: ReportCopy): string {
  if (section.kind === "custom") return section.title?.trim() || t.untitled;
  return t.sectionTitle[section.kind];
}

function mediaUrl(base: string | null, key: string | null): string | null {
  if (!base || !key) return null;
  return `${base.replace(/\/+$/, "")}/${key.split("/").map(encodeURIComponent).join("/")}`;
}

function StatsRow({ stats, t }: { stats: ReportStats; t: ReportCopy }) {
  if (stats.cells.length === 0 && !stats.context) return null;
  return (
    <div className="flex flex-col gap-1.5">
      {stats.cells.length > 0 && (
        <dl className="flex flex-wrap gap-x-6 gap-y-3">
          {stats.cells.map((c) => (
            <div key={c.label} className="report-stat flex flex-col">
              <dd className="order-1 text-title-3 text-foreground">{c.value}</dd>
              <dt className="order-2 text-caption text-muted-foreground">
                <abbr title={t.statNames[c.label] ?? c.label} className="no-underline">
                  {c.label}
                </abbr>
              </dt>
            </div>
          ))}
        </dl>
      )}
      {stats.context && <p className="text-footnote text-muted-foreground">{stats.context}</p>}
    </div>
  );
}

/** The coach's keys: few, numbered, large enough to read on a phone at the gym. */
function KeysList({ items }: { items: string[] }) {
  return (
    <ol className="report-keys flex flex-col gap-3">
      {items.map((item, i) => (
        <li key={i} className="flex items-baseline gap-3">
          <span aria-hidden className="w-5 shrink-0 text-right text-title-3 font-semibold text-muted-foreground nums">
            {i + 1}
          </span>
          <span className="text-title-3 text-foreground [text-wrap:pretty]">{item}</span>
        </li>
      ))}
    </ol>
  );
}

const place = (p: string | null) => (p ? <span className="text-footnote text-muted-foreground"> · {p}</span> : null);

/** How they play: their numbers with the ball and what they allow, a row per number. */
function ProfileTable({ block, t }: { block: ReportProfileBlock; t: ReportCopy }) {
  return (
    <div className="flex flex-col gap-2">
      {block.context && <p className="text-footnote text-muted-foreground">{block.context}</p>}
      <table className="w-full border-collapse text-callout nums">
        <thead>
          <tr className="text-left text-footnote text-muted-foreground">
            <th scope="col" className="pb-1.5 font-normal">
              <span className="sr-only">{t.number}</span>
            </th>
            <th scope="col" className="pb-1.5 text-right font-normal">
              {t.withBall}
            </th>
            <th scope="col" className="pb-1.5 text-right font-normal">
              {t.theyAllow}
            </th>
          </tr>
        </thead>
        <tbody>
          {block.rows.map((r) => (
            <tr key={r.label} className="border-t border-separator">
              <th scope="row" className="py-2 pr-3 text-left font-normal text-foreground">
                {r.label}
              </th>
              <td className="py-2 text-right text-foreground">
                {r.own}
                {place(r.ownPlace)}
              </td>
              <td className="py-2 pl-3 text-right text-foreground">
                {r.allowed}
                {place(r.allowedPlace)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {block.lines.map((l) => (
        <p key={l} className="text-footnote text-muted-foreground">
          {l}
        </p>
      ))}
    </div>
  );
}

/** Their games: a row each, the result or "to play". */
function GamesList({ block, t }: { block: ReportGamesBlock; t: ReportCopy }) {
  return (
    <ul className="flex flex-col">
      {block.rows.map((g, i) => (
        <li key={i} className="flex items-baseline gap-3 border-t border-separator py-2 text-callout first:border-t-0 nums">
          <span className="w-24 shrink-0 text-muted-foreground">{g.date}</span>
          <span className="min-w-0 flex-1 truncate text-foreground">
            {g.home ? t.home : t.away} {g.opponent}
          </span>
          <span className={cn("shrink-0", g.result ? "text-foreground" : "text-muted-foreground")}>{g.result ?? t.toPlay}</span>
        </li>
      ))}
    </ul>
  );
}

function Blocks({ blocks, sectionId, player, mediaBase, t }: { blocks: ReportBlock[]; sectionId: string; player: ReactNode; mediaBase: string | null; t: ReportCopy }) {
  // Consecutive clips sit in one grid; a paragraph or a stats row breaks the run.
  // The section's player (Play all) opens above its first clips.
  const out: ReactNode[] = [];
  let run: ReportClip[] = [];
  let firstClip = true;
  const flush = () => {
    if (run.length === 0) return;
    const clips = run;
    run = [];
    if (firstClip) out.push(<div key="player" className="contents">{player}</div>);
    out.push(
      <div key={`run-${out.length}`} className="grid grid-cols-1 gap-x-4 gap-y-6 min-[40rem]:grid-cols-2 print:grid-cols-2">
        {clips.map((c, i) => (
          <ClipTile key={c.id} clip={c} sectionId={sectionId} src={mediaUrl(mediaBase, c.clipKey)} poster={mediaUrl(mediaBase, c.posterKey)} first={firstClip && i === 0} />
        ))}
      </div>,
    );
    firstClip = false;
  };
  blocks.forEach((b, i) => {
    if (b.kind === "clip") {
      run.push(b);
      return;
    }
    flush();
    if (b.kind === "text") {
      out.push(
        <p key={`t-${i}`} className="report-note text-body text-foreground">
          {b.text}
        </p>,
      );
    } else if (b.kind === "keys") {
      out.push(<KeysList key={`k-${i}`} items={b.items} />);
    } else if (b.kind === "profile") {
      out.push(<ProfileTable key={`p-${i}`} block={b} t={t} />);
    } else if (b.kind === "games") {
      out.push(<GamesList key={`g-${i}`} block={b} t={t} />);
    } else {
      out.push(
        <div key={`s-${i}`} className="flex flex-col gap-1.5">
          <h3 className="text-headline text-foreground">{b.heading}</h3>
          <StatsRow stats={b.stats} t={t} />
        </div>,
      );
    }
  });
  flush();
  return <>{out}</>;
}

/** The player's photo in the section header, in CSS pixels. */
const PHOTO_PX = 56;

function Section({
  section,
  report,
  mediaBase,
  bare,
  next,
  t,
}: {
  section: ReportSection;
  report: ScoutingReport;
  mediaBase: string | null;
  bare?: boolean;
  next: NextSection | null;
  t: ReportCopy;
}) {
  const { header } = report;
  const p = section.player;
  const clips = sectionClips(section);
  const label = [header.title, header.opponent, t.date(header.preparedAt)].filter(Boolean).join(" · ");
  const photo = p ? playerPhotoSources(mediaBase, p.photoKey, PHOTO_PX) : null;
  return (
    <section id={section.id} aria-labelledby={`${section.id}-h`} className={cn("report-section flex flex-col gap-5 print:border-t-0 print:pt-0", bare ? "pt-0" : "border-t border-separator pt-8")}>
      <p className="report-print-only text-footnote text-muted-foreground">{label}</p>
      <div className="report-intro flex flex-col gap-4">
        <div className="flex items-center gap-3">
          {photo && (
            // eslint-disable-next-line @next/next/no-img-element -- a fixed-size photo from our media host
            <img
              aria-hidden
              src={photo.src}
              srcSet={photo.srcSet}
              alt=""
              width={PHOTO_PX}
              height={PHOTO_PX}
              loading="lazy"
              decoding="async"
              className="shrink-0 rounded-full bg-fill-1 object-cover object-top ring-1 ring-foreground/10"
              style={{ width: PHOTO_PX, height: PHOTO_PX }}
            />
          )}
          {/* The shirt number leads the name, large: it's how players know an opponent on court.
              The heading's label already says it, so screen readers skip the figure. */}
          <div className="flex min-w-0 items-baseline gap-2.5">
            {p?.number && (
              <span aria-hidden className="report-number type-hero shrink-0 text-muted-foreground">
                {p.number}
              </span>
            )}
            <div className="min-w-0">
              <h2 id={`${section.id}-h`} aria-label={p?.number ? t.playerNumber(p.name, p.number) : undefined} className="text-title-2 text-foreground">
                {p ? p.name : sectionTitle(section, t)}
              </h2>
              {p?.teamName && <p className="text-subheadline text-muted-foreground">{p.teamName}</p>}
            </div>
          </div>
          {/* Print only: a QR that opens this player's clips. */}
          {p && <PrintQr anchor={section.id} />}
          {/* Screen only: the section's clips one after another. */}
          {mediaBase && (
            <div className="ml-auto self-start pt-1">
              <PlayAllButton sectionId={section.id} clips={clips.length} />
            </div>
          )}
        </div>
        {section.stats && <StatsRow stats={section.stats} t={t} />}
        {section.note && <p className="report-note text-body text-foreground">{section.note}</p>}
      </div>
      <Blocks
        blocks={section.blocks}
        sectionId={section.id}
        mediaBase={mediaBase}
        t={t}
        player={<SectionPlayer sectionId={section.id} title={sectionLabel(section, t)} clips={clips} mediaBase={mediaBase} next={next} />}
      />
    </section>
  );
}

/** A section as the player and the end card name it: "#4 Berg" for a player, else its heading. */
function sectionLabel(section: ReportSection, t: ReportCopy): string {
  if (section.player) return reportJumpItems([section])[0]?.label ?? section.player.name;
  return sectionTitle(section, t);
}

/**
 * `t` holds the page's fixed labels in the reader's language; the report itself is in the coach's words.
 * `embedded`: inside the app's page (/reports/[id]), whose toolbar carries the title.
 */
export function ReportDocument({
  report,
  mediaBase,
  t,
  embedded = false,
  printHref,
}: {
  report: ScoutingReport;
  mediaBase: string | null;
  t: ReportCopy;
  embedded?: boolean;
  /** Where Save as PDF prints from, when not this page (the app's reader prints the public page). */
  printHref?: string;
}) {
  const { header, sections } = report;
  // Each section's next one with clips, for the end of its Play all.
  const nextWithClips = new Map<string, NextSection | null>();
  let following: NextSection | null = null;
  for (let i = sections.length - 1; i >= 0; i--) {
    nextWithClips.set(sections[i].id, following);
    if (sectionClips(sections[i]).length > 0) following = { id: sections[i].id, label: sectionLabel(sections[i], t) };
  }
  // A chip per section, the Team section's first, once the page is long enough to need them.
  const jump: JumpItem[] = reportJumpItems(sections).map((item, i) => (sections[i].player ? item : { ...item, label: sectionTitle(sections[i], t) }));
  const showJump = jump.length >= JUMP_BAR_MIN_SECTIONS;
  const meta = [t.prepared(t.date(header.preparedAt)), t.players(header.players), t.clips(header.clips)].join(" · ");

  const Frame = embedded ? "div" : "main";
  return (
    <Frame
      className={cn(
        "report mx-auto flex w-full max-w-3xl flex-col gap-8 bg-background text-foreground",
        embedded ? "report-embedded pb-4" : "min-h-dvh px-5 pt-[calc(2rem+var(--safe-top))] pb-[calc(2rem+var(--safe-bottom))]",
      )}
    >
      <header className="report-header flex flex-col gap-2">
        <div className="flex items-start justify-between gap-4">
          <p className="text-callout text-muted-foreground">
            {t.kicker}
            {header.opponent ? ` · ${header.opponent}` : ""}
          </p>
          <SaveAsPdf href={printHref} />
        </div>
        <h1 className="text-large-title font-semibold text-foreground [text-wrap:balance]">{header.title}</h1>
        <p className="text-callout text-muted-foreground nums">{meta}</p>
        {header.intro && <p className="report-note mt-2 text-body text-foreground">{header.intro}</p>}
      </header>

      {showJump && <JumpBar items={jump} embedded={embedded} />}

      {sections.length === 0 && <p className="text-body text-muted-foreground">{t.empty}</p>}
      {sections.map((s, i) => (
        // With the jump bar, its own rule already separates the header from the first section.
        <Section key={s.id} section={s} report={report} mediaBase={mediaBase} bare={i === 0 && showJump} next={nextWithClips.get(s.id) ?? null} t={t} />
      ))}

      <FooterMark />
    </Frame>
  );
}
