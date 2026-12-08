"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Check, Play } from "lucide-react";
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
import { SectionLabel } from "@/components/ui/hairline-list";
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
 * the cut). Until the frame shows, or without a clip, the team's crest sits
 * centred on a quiet fill; over the frame it moves to a corner. A thin bar
 * along the bottom shows how far the player has got, a check that it's all
 * watched, a small label that it's new.
 */
function Poster({
  playlist,
  crest,
  size,
  newLabel,
}: {
  playlist: FeedPlaylist;
  crest: LeagueTeam | null;
  size: "tile" | "hero";
  /** "Ny": the tile's label for a playlist not opened yet. */
  newLabel?: string;
}) {
  const [boxRef, near] = useNearScreen<HTMLSpanElement>();
  const [frame, setFrame] = useState<"loading" | "shown" | "failed">("loading");
  const state = watchStateOf(playlist);
  const progress = playlist.clipCount > 0 ? Math.min(1, playlist.watchedCount / playlist.clipCount) : 0;
  const hero = size === "hero";
  const clip = playlist.posterClipUrl && frame !== "failed" ? playlist.posterClipUrl : null;
  const radius = hero ? "rounded-2xl" : "rounded-xl";
  return (
    <span
      ref={boxRef}
      aria-hidden
      className={cn("relative flex aspect-video w-full shrink-0 items-center justify-center overflow-hidden bg-fill-2", radius)}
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
          crest.logoUrl && (
            <span className={cn("absolute", hero ? "top-3 left-3" : "top-2 right-2")}>
              <TeamCrest team={crest} size={hero ? 32 : 22} />
            </span>
          )
        ) : (
          <TeamCrest team={crest} size={hero ? 72 : 44} />
        ))}
      {/* A hairline over the frame keeps a dark frame's edge on a dark page. */}
      <span className={cn("pointer-events-none absolute inset-0 ring-1 ring-black/5 ring-inset dark:ring-white/10", radius)} />
      {newLabel && state === "new" && (
        <span className="absolute top-2 left-2 rounded-full bg-foreground px-2 py-0.5 text-[12px] leading-4 font-semibold text-background">
          {newLabel}
        </span>
      )}
      {state === "progress" && (
        <span className={cn("absolute inset-x-0 bottom-0 bg-black/30", hero ? "h-[3px]" : "h-1")}>
          <span className="block h-full origin-left bg-white" style={{ transform: `scaleX(${progress})` }} />
        </span>
      )}
      {state === "watched" && (
        <span
          className={cn(
            "absolute flex items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm",
            hero ? "right-3 bottom-3 size-6" : "right-2 bottom-2 size-5",
          )}
        >
          <Check className={cn("stroke-[3]", hero ? "size-3.5" : "size-3")} />
        </span>
      )}
    </span>
  );
}

/**
 * One playlist in the grid: the frame, the title in up to two lines, and one
 * quiet line of clips and when. The coach and the team are named only when
 * the feed holds more than one of them; otherwise every tile would repeat it.
 */
function FeedTile({
  playlist,
  crest,
  onPress,
  showSharer,
  showTeam,
  t,
}: {
  playlist: FeedPlaylist;
  crest: LeagueTeam | null;
  onPress: () => void;
  showSharer: boolean;
  showTeam: boolean;
  t: T;
}) {
  const meta = [
    showSharer ? (playlist.sharerName ?? t.aCoach) : null,
    showTeam && playlist.teamNames && playlist.teamNames.length > 0 ? playlist.teamNames.join(", ") : null,
    t.clipCount(playlist.clipCount),
    t.ago(playlist.sharedAt),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    // A pressable div, not a <button>: the meta line must truncate (see pressable.ts).
    <div
      {...pressable(onPress)}
      className="group flex min-w-0 cursor-default flex-col gap-2 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-selection focus-visible:ring-offset-4 focus-visible:ring-offset-background"
    >
      <span className="block transition-[transform,filter] duration-100 ease-out group-hover:brightness-[1.04] group-active:scale-[0.98]">
        <Poster playlist={playlist} crest={crest} size="tile" newLabel={t.newBadge} />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5 px-0.5">
        <span className="line-clamp-2 text-[15px] leading-[1.3] font-semibold text-foreground [overflow-wrap:anywhere]">
          {playlist.name}
        </span>
        <span className="truncate text-callout text-muted-foreground nums">{meta}</span>
      </span>
    </div>
  );
}

function Section({
  title,
  playlists,
  crestFor,
  onPress,
  showSharer,
  showTeam,
  t,
}: {
  title?: string;
  playlists: FeedPlaylist[];
  crestFor: (p: FeedPlaylist) => LeagueTeam | null;
  /** A started playlist plays on from where the player stopped; the others open. */
  onPress: (p: FeedPlaylist) => void;
  showSharer: boolean;
  showTeam: boolean;
  t: T;
}) {
  if (playlists.length === 0) return null;
  return (
    <section>
      {title && <SectionLabel title={title} />}
      <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 sm:gap-x-4 sm:gap-y-6">
        {playlists.map((p) => (
          <FeedTile
            key={p.id}
            playlist={p}
            crest={crestFor(p)}
            onPress={() => onPress(p)}
            showSharer={showSharer}
            showTeam={showTeam}
            t={t}
          />
        ))}
      </div>
    </section>
  );
}

/** A filter chip: ink when on, a quiet fill when off (as the team picker's league chips). */
function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "h-8 shrink-0 rounded-full px-3.5 text-[14px] font-medium whitespace-nowrap outline-none transition-[background-color,color,transform] duration-100 active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-selection",
        on ? "bg-foreground text-background" : "bg-fill-1 text-foreground hover:bg-fill-2",
      )}
    >
      {children}
    </button>
  );
}

const NO_CREST = () => null;

/**
 * The recipient's landing view: the one thing to watch next, then what's
 * new, what's part-watched and what's done, each playlist a poster in a
 * grid. The filtering and the call to action live in
 * @scoutable/shared/lib/playlist-feed (shared with desktop and mobile,
 * tested there). Search sits in the page's toolbar; the filters are one row
 * of chips above the grid: what's been watched, then the teams and the
 * coaches, only when there's more than one of them.
 */
export function PlaylistFeed({
  playlists,
  filters,
  onWatchChange,
  onSourceChange,
  onSharerChange,
  onClearFilters,
  onOpen,
  onResume,
  emptyBody,
  emptyPicture,
  crestFor = NO_CREST,
  welcome,
  sourceOptions = [],
  sharerOptions = [],
}: {
  playlists: FeedPlaylist[];
  filters: FeedFilters;
  onWatchChange: (watch: WatchFilter) => void;
  onSourceChange: (source: string) => void;
  onSharerChange: (sharer: string) => void;
  onClearFilters: () => void;
  onOpen: (id: string) => void;
  onResume: (id: string) => void;
  emptyBody?: string;
  /** The player's team crest, for the empty feed. */
  emptyPicture?: React.ReactNode;
  /** The crest of the team a playlist was shared through, when the player has told us their team. */
  crestFor?: (p: FeedPlaylist) => LeagueTeam | null;
  welcome?: React.ReactNode;
  /** Where playlists came from ("all", "direct", `team:<id>`), each with its label. */
  sourceOptions?: SourceOption[];
  /** The coaches who shared ("all" and each sharer's id), when more than one did. */
  sharerOptions?: { value: string; label: string }[];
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
  // One hero, then the grid: the playlist in the hero isn't listed again under it.
  const heroId = showHero && hero && hero.kind !== "done" ? hero.playlist.id : undefined;
  const sections = useMemo(() => feedSections(visible, heroId), [visible, heroId]);
  // Named on a tile only when it tells playlists apart.
  const showSharer = useMemo(() => new Set(playlists.map((p) => p.sharerId).filter(Boolean)).size > 1, [playlists]);
  const showTeam = useMemo(() => new Set(playlists.flatMap((p) => p.teamIds ?? [])).size > 1, [playlists]);
  const sources = sourceOptions.filter((o) => o.value !== "all");
  const sharers = sharerOptions.filter((o) => o.value !== "all");
  const onTile = (p: FeedPlaylist) => (watchStateOf(p) === "progress" ? onResume(p.id) : onOpen(p.id));

  if (playlists.length === 0) {
    return (
      <>
        {welcome}
        <EmptyState picture={emptyPicture} title={t.emptyTitle} body={emptyBody ?? t.emptyBody} />
      </>
    );
  }

  // A state with nothing in it isn't offered, unless it's the one on.
  const watchChips: { value: WatchFilter; label: string }[] = (
    [
      { value: "all", label: t.all },
      { value: "new", label: t.filterNew },
      { value: "progress", label: t.filterProgress },
      { value: "watched", label: t.filterWatched },
    ] as const
  ).filter((c) => c.value === "all" || c.value === filters.watch || counts[c.value] > 0);
  const showSources = sources.length > 1;
  const showSharers = sharers.length > 1;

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

      {/* One row of chips; it scrolls sideways on a phone rather than wrapping. */}
      <div
        role="group"
        aria-label={t.show}
        className="-mx-4 -my-1 flex items-center gap-2 overflow-x-auto px-4 py-1 [scrollbar-width:none] lg:mx-0 lg:px-0 [&::-webkit-scrollbar]:hidden"
      >
        {watchChips.map((c) => (
          <Chip key={c.value} on={filters.watch === c.value} onClick={() => onWatchChange(c.value)}>
            {c.label}
          </Chip>
        ))}
        {/* A team or a coach is picked by its chip and let go by tapping it again. */}
        {showSources && <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-separator" />}
        {showSources &&
          sources.map((o) => (
            <Chip
              key={o.value}
              on={filters.source === o.value}
              onClick={() => onSourceChange(filters.source === o.value ? "all" : o.value)}
            >
              {o.label}
            </Chip>
          ))}
        {showSharers && <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-separator" />}
        {showSharers &&
          sharers.map((o) => (
            <Chip
              key={o.value}
              on={filters.sharer === o.value}
              onClick={() => onSharerChange(filters.sharer === o.value ? "all" : o.value)}
            >
              {o.label}
            </Chip>
          ))}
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
          {(["new", "progress", "watched"] as const).map((state) => (
            <Section
              key={state}
              title={state === "new" ? t.sectionNew : state === "progress" ? t.sectionProgress : t.sectionWatched}
              playlists={sections[state]}
              crestFor={crestFor}
              onPress={onTile}
              showSharer={showSharer}
              showTeam={showTeam}
              t={t}
            />
          ))}
        </>
      ) : (
        <Section
          playlists={[...visible].sort(filters.watch === "progress" ? byLastWatched : byNewest)}
          crestFor={crestFor}
          onPress={onTile}
          showSharer={showSharer}
          showTeam={showTeam}
          t={t}
        />
      )}
    </div>
  );
}
