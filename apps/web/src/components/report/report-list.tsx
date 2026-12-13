"use client";

/**
 * Scouting reports in a list (/reports), as the phones list them
 * (apps/mobile components/report/ReportRow.tsx): each report's picture is the
 * scouted team's crest on a neutral tile, with the faces of the players the
 * coach picked at the right, each with its shirt number on a small ink tab
 * (players know opponents by number). The team in the title, one meta line,
 * an ink dot while unread, a thin ink bar while part-watched. The next game's
 * report leads as the hero: a real frame from its clips, the crest in the
 * corner, the time of the game, the faces and one ink action.
 */
import { useCallback, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { findClubCrest } from "@scoutable/shared/lib/club-crest";
import type { LeagueTeam } from "@scoutable/shared/types/league-team";
import { TeamCrest } from "@/components/team-picker";
import { PlayFace } from "@/components/playlist/play-card";
import { Button } from "@/components/ui/button";
import { SectionLabel } from "@/components/ui/hairline-list";
import { useTeamCatalog } from "@/lib/my-team";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import type { ReportsCopy } from "@/lib/i18n/messages/reports";
import { cn } from "@/lib/utils";
import { reportPoster, sectionFaces, useReportPage, type ReportFace } from "./use-reports";

function clock(d: Date): string {
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** A short date in the reader's language: "28 nov", "28 Nov". */
export function shortDate(at: string, lang: "sv" | "en"): string {
  const t = Date.parse(at);
  if (Number.isNaN(t)) return "";
  return new Intl.DateTimeFormat(lang === "sv" ? "sv-SE" : "en-GB", { day: "numeric", month: "short" }).format(new Date(t)).replace(".", "");
}

/** When the game is: "I morgon 15:00", "lör 28 nov 15:00", in the reader's time. */
export function gameWhen(at: string | null | undefined, t: ReportsCopy, lang: "sv" | "en", now: number = Date.now()): string | null {
  if (!at) return null;
  const ms = Date.parse(at);
  if (Number.isNaN(ms)) return null;
  const d = new Date(ms);
  const days = Math.round((startOfDay(ms) - startOfDay(now)) / 86_400_000);
  if (days === 0) return t.today(clock(d));
  if (days === 1) return t.tomorrow(clock(d));
  if (days === -1) return t.yesterday(clock(d));
  return t.onDay(t.days[d.getDay()], shortDate(at, lang), clock(d));
}

/** The game's time while it is still to come (until three hours after tip-off); null after. */
export function upcomingGameWhen(at: string | null | undefined, t: ReportsCopy, lang: "sv" | "en", now: number = Date.now()): string | null {
  if (!at) return null;
  const ms = Date.parse(at);
  if (Number.isNaN(ms) || ms < now - 3 * 60 * 60 * 1000) return null;
  return gameWhen(at, t, lang, now);
}

/** The scouted team's crest, matched by name in the league catalogue (read once per visit). */
export function useOpponentCrest(name: string): Pick<LeagueTeam, "name" | "logoUrl"> {
  const { teams } = useTeamCatalog();
  return useMemo(() => ({ name, logoUrl: teams ? findClubCrest({ name, logoUrl: null }, { catalog: teams }) : null }), [name, teams]);
}

/** Mounts what needs the network once the row comes near the screen, and keeps it. */
function useNearScreen<T extends Element>(): [(el: T | null) => void, boolean] {
  const [near, setNear] = useState(false);
  const observer = useRef<IntersectionObserver | null>(null);
  const ref = useCallback((el: T | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: "300px 0px" },
    );
    io.observe(el);
    observer.current = io;
  }, []);
  return [ref, near];
}

/** The crest on a neutral tile: a row's picture. */
function CrestTile({ team, size = 56 }: { team: Pick<LeagueTeam, "name" | "logoUrl">; size?: number }) {
  return (
    <span aria-hidden className="flex shrink-0 items-center justify-center bg-fill-1" style={{ width: size, height: size, borderRadius: Math.round(size * 0.23) }}>
      <TeamCrest team={team} size={Math.round(size * 0.72)} />
    </span>
  );
}

/**
 * Up to three faces overlapping, each ringed in the page colour so the overlap
 * reads, the shirt number on a small ink tab at the foot of each.
 */
export function FaceStack({ faces, size = 30 }: { faces: ReportFace[]; size?: number }) {
  if (faces.length === 0) return null;
  const tab = Math.round(size * 0.52);
  return (
    <span aria-hidden className={cn("flex shrink-0", faces.some((f) => f.number) && "pb-2")}>
      {faces.map((f, i) => (
        <span key={`${f.name}-${i}`} className="relative rounded-full ring-2 ring-background" style={{ marginLeft: i === 0 ? 0 : -size * 0.3, zIndex: faces.length - i }}>
          <PlayFace name={f.name} photoUrl={f.photoUrl} size={size} />
          {f.number && (
            <span
              className="type-hero absolute left-1/2 flex -translate-x-1/2 items-center justify-center rounded-[4px] bg-foreground px-[3px] text-background ring-[1.5px] ring-background"
              style={{ bottom: -Math.round(tab * 0.5), minWidth: tab, height: tab, fontSize: tab - 3, lineHeight: 1 }}
            >
              {f.number}
            </span>
          )}
        </span>
      ))}
    </span>
  );
}

/** A thin ink bar for how much is watched; nothing before the first clip or once all are. */
function ProgressBar({ watched, total }: { watched: number; total: number }) {
  if (total <= 0 || watched <= 0 || watched >= total) return null;
  return (
    <span aria-hidden className="mt-1.5 block h-[3px] w-full max-w-40 overflow-hidden rounded-full bg-fill-3">
      <span className="block h-full origin-left rounded-full bg-foreground" style={{ transform: `scaleX(${Math.max(0.04, watched / total)})` }} />
    </span>
  );
}

export interface ReportListItem {
  id: string;
  /** The team it scouts, else its title. */
  name: string;
  meta: string;
  href: string;
  isNew?: boolean;
  progress?: { watched: number; total: number };
}

/** One report: crest tile, name, one meta line, faces at the right. */
export function ReportRow({ item, newLabel }: { item: ReportListItem; newLabel: string }) {
  const [boxRef, near] = useNearScreen<HTMLAnchorElement>();
  const page = useReportPage(item.id, near);
  const faces = useMemo(() => (page?.valid ? sectionFaces(page.report.sections) : []), [page]);
  const crest = useOpponentCrest(item.name);
  return (
    <Link
      ref={boxRef}
      href={item.href}
      className="flex min-h-[80px] w-full cursor-default items-center gap-3.5 px-4 py-3 outline-none transition-colors duration-100 hover:bg-fill-1 active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection lg:px-1"
    >
      <CrestTile team={crest} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[16px] leading-tight font-semibold text-foreground">{item.name}</span>
          {item.isNew && (
            <span className="size-2 shrink-0 rounded-full bg-foreground">
              <span className="sr-only">{newLabel}</span>
            </span>
          )}
        </span>
        <span className="mt-0.5 truncate text-callout text-muted-foreground nums">{item.meta}</span>
        {item.progress && <ProgressBar {...item.progress} />}
      </span>
      <span className="hidden min-[380px]:flex">
        <FaceStack faces={faces} />
      </span>
    </Link>
  );
}

/** A group of rows under its label: Kommande, Tidigare. */
export function ReportGroup({ title, items, newLabel }: { title: string; items: ReportListItem[]; newLabel: string }) {
  if (items.length === 0) return null;
  return (
    <section>
      <SectionLabel title={title} />
      <ul className="-mx-4 divide-y divide-separator border-y border-separator lg:mx-0">
        {items.map((item) => (
          <li key={item.id}>
            <ReportRow item={item} newLabel={newLabel} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The next game's report: a frame from its clips with the crest in the
 * corner (the crest centred on a quiet fill until a frame shows, or without
 * one), when the game is, the team as the title, one meta line, the faces and
 * one ink action.
 */
export function ReportHero({
  item,
  kicker,
  action,
}: {
  item: ReportListItem;
  /** "Nästa match · I morgon 15:00" */
  kicker: string;
  action: string;
}) {
  const reduced = useReducedMotionSafe();
  const page = useReportPage(item.id);
  const crest = useOpponentCrest(item.name);
  const poster = page?.valid ? reportPoster(page.report.sections) : null;
  const faces = useMemo(() => (page?.valid ? sectionFaces(page.report.sections) : []), [page]);
  const [frame, setFrame] = useState<"loading" | "shown" | "failed">("loading");
  const showFrame = poster && frame !== "failed";
  return (
    <motion.section
      initial={reduced ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={springs.gentle}
      className="flex flex-col gap-4"
    >
      <Link href={item.href} tabIndex={-1} aria-hidden className="block cursor-default transition-transform duration-100 ease-out active:scale-[0.99]">
        <span className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-2xl bg-fill-2">
          {showFrame && (
            // eslint-disable-next-line @next/next/no-img-element -- a poster frame from our media host
            <img
              src={poster}
              alt=""
              onLoad={() => setFrame("shown")}
              onError={() => setFrame("failed")}
              className={cn("absolute inset-0 size-full object-cover transition-opacity duration-300", frame === "shown" ? "opacity-100" : "opacity-0")}
            />
          )}
          {showFrame && frame === "shown" ? (
            crest.logoUrl && (
              <span className="absolute top-3 left-3">
                <TeamCrest team={crest} size={36} />
              </span>
            )
          ) : (
            <TeamCrest team={crest} size={80} />
          )}
          <span className="pointer-events-none absolute inset-0 rounded-2xl ring-1 ring-black/5 ring-inset dark:ring-white/10" />
        </span>
      </Link>
      <div className="flex items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col">
          <p className="text-subheadline font-semibold text-muted-foreground nums">{kicker}</p>
          <h2 className="type-title mt-1 text-[28px] text-foreground [overflow-wrap:anywhere]">{item.name}</h2>
          <p className="mt-1.5 text-callout text-muted-foreground nums">{item.meta}</p>
          {item.progress && <ProgressBar {...item.progress} />}
        </div>
        <span className="pt-1">
          <FaceStack faces={faces} size={40} />
        </span>
      </div>
      <Button size="xl" className="sm:w-fit" asChild>
        <Link href={item.href}>{action}</Link>
      </Button>
    </motion.section>
  );
}
