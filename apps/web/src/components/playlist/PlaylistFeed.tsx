"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Check, ChevronRight, Play } from "lucide-react";
import {
  byLastWatched,
  byNewest,
  computeHero,
  feedCounts,
  feedSections,
  filterFeed,
  visibleFeed,
  watchStateOf,
  type FeedPlaylist,
  type WatchFilter,
} from "@scoutable/shared/lib/playlist-feed";
import type { LeagueTeam } from "@scoutable/shared/types/league-team";
import { EmptyState } from "@/components/empty-state";
import { TeamCrest } from "@/components/team-picker";
import { Button } from "@/components/ui/button";
import { HairlineList, SectionLabel } from "@/components/ui/hairline-list";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useCopy } from "@/lib/i18n";
import { PLAYLISTS_COPY } from "@/lib/i18n/messages/playlists";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { pressable } from "@/lib/pressable";
import { cn } from "@/lib/utils";

export interface SourceOption {
  /** "all" | "direct" | `team:<id>` */
  value: string;
  label: string;
}

export interface FeedFilters {
  query: string;
  /** "all" or a sharer's user id. */
  sharer: string;
  /** "all" | "direct" | `team:<id>`. */
  source: string;
  watch: WatchFilter;
}

export const EMPTY_FEED_FILTERS: FeedFilters = { query: "", sharer: "all", source: "all", watch: "all" };

type T = (typeof PLAYLISTS_COPY)["sv"];

/**
 * Mounts its children once the box has come near the screen, and keeps them:
 * a feed of posters loads only the frames it shows.
 */
function useNearScreen<T extends Element>(): [React.RefCallback<T>, boolean] {
  const [near, setNear] = useState(false);
  const observer = useRef<IntersectionObserver | null>(null);
  const ref = useCallback((el: T | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el || typeof IntersectionObserver === "undefined") {
      if (el) setNear(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: "200px 0px" },
    );
    io.observe(el);
    observer.current = io;
  }, []);
  return [ref, near];
}

/**
 * A playlist's poster: a real frame from its first clip (a second in, past
 * the cut), with the team's crest small in the corner. Without a clip, the
 * crest alone on a quiet fill. A thin bar along the bottom shows how far the
 * player has got.
 */
function Poster({
  playlist,
  crest,
  size,
}: {
  playlist: FeedPlaylist;
  crest: LeagueTeam | null;
  size: "row" | "hero";
}) {
  const [boxRef, near] = useNearScreen<HTMLSpanElement>();
  const [frame, setFrame] = useState<"loading" | "shown" | "failed">("loading");
  const state = watchStateOf(playlist);
  const progress = playlist.clipCount > 0 ? Math.min(1, playlist.watchedCount / playlist.clipCount) : 0;
  const hero = size === "hero";
  const clip = playlist.posterClipUrl && frame !== "failed" ? playlist.posterClipUrl : null;
  return (
    <span
      ref={boxRef}
      aria-hidden
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden bg-fill-2",
        hero ? "aspect-video w-full rounded-2xl" : "h-[50px] w-[88px] rounded-[10px]",
      )}
    >
      {clip && near && (
        <video
          muted
          playsInline
          preload="metadata"
          tabIndex={-1}
          src={`${clip}#t=1`}
          // Safari may hold back loadeddata under preload="metadata"; the seek to #t=1 still lands.
          onLoadedData={() => setFrame("shown")}
          onSeeked={() => setFrame("shown")}
          onCanPlay={() => setFrame("shown")}
          onError={() => setFrame("failed")}
          className={cn(
            "absolute inset-0 size-full object-cover transition-opacity duration-300",
            frame === "shown" ? "opacity-100" : "opacity-0",
          )}
        />
      )}
      {/* Over a frame only a real crest: the initials stand-in is too faint on footage. */}
      {crest &&
        (clip && frame === "shown" ? (
          crest.logoUrl && <span className={cn("absolute", hero ? "top-3 left-3" : "top-1 left-1")}>
            <TeamCrest team={crest} size={hero ? 32 : 16} />
          </span>
        ) : (
          <TeamCrest team={crest} size={hero ? 72 : 28} />
        ))}
      {/* A hairline over the frame keeps a dark frame's edge on a dark page. */}
      <span className={cn("pointer-events-none absolute inset-0 ring-1 ring-black/5 ring-inset dark:ring-white/10", hero ? "rounded-2xl" : "rounded-[10px]")} />
      {state === "progress" && (
        <span className="absolute inset-x-0 bottom-0 h-[3px] bg-black/25">
          <span className="block h-full origin-left bg-white" style={{ transform: `scaleX(${progress})` }} />
        </span>
      )}
      {state === "watched" && (
        <span className="absolute right-1 bottom-1 flex size-4 items-center justify-center rounded-full bg-black/55 text-white">
          <Check className="size-2.5 stroke-[3]" />
        </span>
      )}
    </span>
  );
}

function FeedRow({
  playlist,
  crest,
  onOpen,
  onResume,
  t,
}: {
  playlist: FeedPlaylist;
  crest: LeagueTeam | null;
  onOpen: () => void;
  onResume?: () => void;
  t: T;
}) {
  const state = watchStateOf(playlist);
  const left = Math.max(0, playlist.clipCount - playlist.watchedCount);
  const from = [
    playlist.sharerName ?? t.aCoach,
    playlist.teamNames && playlist.teamNames.length > 0 ? playlist.teamNames.join(", ") : null,
    t.ago(playlist.sharedAt),
  ]
    .filter(Boolean)
    .join(" · ");
  const status =
    state === "progress"
      ? t.clipsLeft(left, playlist.clipCount)
      : state === "watched"
        ? `${t.watchedAll} · ${t.clipCount(playlist.clipCount)}`
        : t.clipCount(playlist.clipCount);
  return (
    <div className="flex items-center">
      {/* A pressable div, not a <button>: the title must truncate (see pressable.ts). */}
      <div
        {...pressable(onOpen)}
        className="flex min-h-[72px] min-w-0 flex-1 cursor-default items-center gap-3 px-4 py-2.5 text-left outline-none transition-colors duration-100 hover:bg-fill-1 active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection lg:px-1"
      >
        <Poster playlist={playlist} crest={crest} size="row" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-2">
            <span className={cn("truncate text-[15px] text-foreground", state === "new" ? "font-semibold" : "font-medium")}>
              {playlist.name}
            </span>
            {state === "new" && (
              <span className="shrink-0 text-caption font-semibold text-muted-foreground uppercase">{t.newBadge}</span>
            )}
          </span>
          <span className="truncate text-callout text-muted-foreground">{from}</span>
          <span className="truncate text-callout text-muted-foreground nums">{status}</span>
        </span>
        {!onResume && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground/60" />}
      </div>
      {onResume && (
        <Button size="sm" variant="ghost" className="mr-2 shrink-0 lg:mr-0" onClick={onResume}>
          <Play className="fill-current" />
          {t.resume}
        </Button>
      )}
    </div>
  );
}

function Section({
  title,
  playlists,
  crestFor,
  onOpen,
  onResume,
  t,
}: {
  title?: string;
  playlists: FeedPlaylist[];
  crestFor: (p: FeedPlaylist) => LeagueTeam | null;
  onOpen: (id: string) => void;
  onResume?: (id: string) => void;
  t: T;
}) {
  if (playlists.length === 0) return null;
  return (
    <section>
      {title && <SectionLabel title={title} trailing={<span className="nums">{playlists.length}</span>} />}
      <HairlineList>
        {playlists.map((p) => (
          <FeedRow
            key={p.id}
            playlist={p}
            crest={crestFor(p)}
            onOpen={() => onOpen(p.id)}
            onResume={onResume && watchStateOf(p) === "progress" ? () => onResume(p.id) : undefined}
            t={t}
          />
        ))}
      </HairlineList>
    </section>
  );
}

const NO_CREST = () => null;

/**
 * The recipient's landing view: the one thing to watch next, then what's
 * new, what's part-watched and what's done, each playlist a poster row. The
 * filtering, counts and the call to action live in
 * @scoutable/shared/lib/playlist-feed (shared with desktop and mobile,
 * tested there). Search sits in the page's toolbar, and so do the From/Team
 * filters beside the sidebar; on narrower screens the page hands them in as
 * `filterControls`, shown above the list.
 */
export function PlaylistFeed({
  playlists,
  filters,
  onWatchChange,
  onClearFilters,
  onOpen,
  onResume,
  emptyBody,
  emptyPicture,
  crestFor = NO_CREST,
  welcome,
  filterControls,
}: {
  playlists: FeedPlaylist[];
  filters: FeedFilters;
  onWatchChange: (watch: WatchFilter) => void;
  onClearFilters: () => void;
  onOpen: (id: string) => void;
  onResume: (id: string) => void;
  emptyBody?: string;
  /** The player's team crest, for the empty feed. */
  emptyPicture?: React.ReactNode;
  /** The crest of the team a playlist was shared through, when the player has told us their team. */
  crestFor?: (p: FeedPlaylist) => LeagueTeam | null;
  welcome?: React.ReactNode;
  filterControls?: React.ReactNode;
}) {
  const t = useCopy(PLAYLISTS_COPY);
  const reduced = useReducedMotionSafe();
  const inScope = useMemo(
    () => filterFeed(playlists, { query: filters.query, sharer: filters.sharer, source: filters.source }),
    [playlists, filters.query, filters.sharer, filters.source],
  );
  const counts = useMemo(() => feedCounts(inScope), [inScope]);
  const visible = useMemo(() => visibleFeed(inScope, filters.watch), [inScope, filters.watch]);
  // Over ALL playlists: a call to action, not a search result.
  const hero = useMemo(() => computeHero(playlists), [playlists]);
  const searching = filters.query.trim().length > 0;
  const showHero = !searching && filters.watch === "all";
  // One hero, then the rows: the playlist in the hero isn't listed again under it.
  const heroId = showHero && hero && hero.kind !== "done" ? hero.playlist.id : undefined;
  const sections = useMemo(() => feedSections(visible, heroId), [visible, heroId]);

  if (playlists.length === 0) {
    return (
      <>
        {welcome}
        <EmptyState picture={emptyPicture} title={t.emptyTitle} body={emptyBody ?? t.emptyBody} />
      </>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      {welcome}

      {hero && hero.kind !== "done" && showHero && (
        <motion.section
          initial={reduced ? false : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={springs.gentle}
          className="flex flex-col gap-4"
        >
          {/* The frame plays the playlist too; the button below is its keyboard and screen-reader way in. */}
          <div
            aria-hidden
            onClick={() => onResume(hero.playlist.id)}
            className="cursor-default transition-transform duration-100 ease-out active:scale-[0.99]"
          >
            <Poster playlist={hero.playlist} crest={crestFor(hero.playlist)} size="hero" />
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            <p className="text-subheadline font-semibold text-muted-foreground">
              {hero.kind === "continue" ? t.heroContinue : hero.count === 1 ? t.heroNewOne : t.heroNewMany(hero.count)}
            </p>
            <h2 className="type-title mt-1 text-[28px] text-foreground [overflow-wrap:anywhere]">
              {hero.playlist.name}
            </h2>
            <p className="mt-2 text-callout text-muted-foreground nums">
              {[
                hero.playlist.sharerName ?? t.aCoach,
                hero.kind === "continue"
                  ? t.clipsLeft(Math.max(0, hero.playlist.clipCount - hero.playlist.watchedCount), hero.playlist.clipCount)
                  : t.clipCount(hero.playlist.clipCount),
              ].join(" · ")}
            </p>
            <Button size="xl" className="mt-4 sm:w-fit" onClick={() => onResume(hero.playlist.id)}>
              <Play className="fill-current" />
              {hero.kind === "continue" ? t.resume : t.watch}
            </Button>
          </div>
        </motion.section>
      )}
      {hero?.kind === "done" && showHero && (
        <p className="flex items-center gap-1.5 px-0.5 text-callout text-muted-foreground">
          <Check className="size-4" />
          {t.caughtUp}
        </p>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <SegmentedControl
          aria-label={t.show}
          className="self-start"
          value={filters.watch}
          onValueChange={onWatchChange}
          options={[
            { value: "all", label: <>{t.all} <span className="opacity-60 nums">{counts.all}</span></> },
            { value: "new", label: <>{t.filterNew} <span className="opacity-60 nums">{counts.new}</span></> },
            { value: "progress", label: <>{t.filterProgress} <span className="opacity-60 nums">{counts.progress}</span></> },
            { value: "watched", label: <>{t.filterWatched} <span className="opacity-60 nums">{counts.watched}</span></> },
          ]}
        />
        {filterControls && <div className="flex flex-wrap items-center gap-2 lg:hidden">{filterControls}</div>}
      </div>

      {visible.length === 0 ? (
        <EmptyState
          title={t.noMatchTitle}
          body={t.noMatchBody}
          action={
            <Button variant="ghost" size="sm" onClick={onClearFilters}>
              {t.clearFilters}
            </Button>
          }
        />
      ) : filters.watch === "all" ? (
        <>
          <Section title={t.sectionNew} playlists={sections.new} crestFor={crestFor} onOpen={onOpen} t={t} />
          <Section
            title={t.sectionProgress}
            playlists={sections.progress}
            crestFor={crestFor}
            onOpen={onOpen}
            onResume={onResume}
            t={t}
          />
          <Section title={t.sectionWatched} playlists={sections.watched} crestFor={crestFor} onOpen={onOpen} t={t} />
        </>
      ) : (
        <Section
          playlists={[...visible].sort(filters.watch === "progress" ? byLastWatched : byNewest)}
          crestFor={crestFor}
          onOpen={onOpen}
          onResume={filters.watch === "progress" ? onResume : undefined}
          t={t}
        />
      )}
    </div>
  );
}
