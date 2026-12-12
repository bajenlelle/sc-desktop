import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowDown, ArrowUp } from "lucide-react";
import { periodLabel } from "@scoutable/shared/lib/events";
import { teamCode } from "@scoutable/shared/lib/play-row";
import type { GameFlow, ScorePoint } from "@scoutable/shared/lib/game-flow";
import type { GameRow } from "@scoutable/shared/lib/game-list";
import type { TimedPlay } from "@scoutable/shared/lib/game-timeline";
import type { TimedCustomClip } from "@scoutable/shared/lib/clip-composer";
import type { PlayByPlayEvent } from "@scoutable/shared/types/match";
import { customClipPeopleWords } from "@scoutable/shared/lib/custom-clip";
import type { Label } from "@scoutable/shared/types/labels";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { riseVariants, useReducedMotionSafe } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { GamePlayRow, type CollectStatus } from "./game-play-row";
import { GameCustomRow } from "./game-custom-row";
import { LIST_GROUP, listSelecting } from "@/components/plays/play-row";

const NO_LABELS: readonly Label[] = [];
/** How long one of the list's own scrolls can take: scroll events inside it aren't the coach's. */
const OWN_SCROLL_MS = 700;
/** A scroll event this soon after one of the list's own belongs to the same scroll, however long it runs. */
const OWN_SCROLL_GRACE_MS = 160;
/** The sticky period header covers this much of the list's top. */
const HEADER_PX = 28;
/** The room kept under the current row, so the play to come is in view (the rows' own scroll margin). */
const LOOKAHEAD_PX = 64;

/**
 * The game as a list: each period under its header (its score, how many
 * plays are listed), the plays, and between them what happened around them:
 * timeouts, runs, the end of each period.
 *
 * The current play's row follows playback. The moment the coach scrolls the
 * list themselves, following stops and a "Jump to now" pill points the way
 * back; it resumes when they press it, when they seek (a row, the timeline,
 * a key: `followSignal` changes), or when they scroll the current row back
 * into view. A game coming back opens the list where it was left
 * (`restoreScroll`), and leaving hands its scroll to `onLeave`.
 *
 * A play's menu (right-click) is one menu for the whole list, not one per
 * row: `rowMenu` draws it for the play it opened on, so the memoised rows
 * don't redraw when the playlists change. Markers and headers have none.
 *
 * Plays the coach picks (⌘-click, Shift-click, a row's check) are
 * `selected`; what can be done with them is the count line over the list
 * (PlaysCountLine's selection), which leaves the rows uncovered.
 */
export const GamePlayList = memo(function GamePlayList({
  rows,
  hasPlays,
  activeKey,
  selected,
  inClip,
  playing,
  showTeam,
  flow,
  teams,
  labels,
  assignments,
  statusOf,
  targetName,
  labelPickerFor,
  renderLabelPicker,
  followSignal,
  reveal,
  restoreScroll,
  onLeave,
  onPress,
  onAdd,
  onRemove,
  onLabel,
  onMarker,
  onClearFilters,
  rowMenu,
  selecting,
  custom,
  yoursOnly = false,
}: {
  rows: readonly GameRow[];
  /** The game has plays at all (an empty list is then the filters' doing). */
  hasPlays: boolean;
  activeKey: string | null;
  /** The plays picked into the selection, by key. */
  selected: ReadonlySet<string>;
  /** The plays inside the clip being made, tinted while the composer is open. */
  inClip?: ReadonlySet<string>;
  /** Footage is on the stage: the current row is playing, not merely selected. */
  playing: boolean;
  /** Both teams are listed: each row names its team. */
  showTeam: boolean;
  flow: GameFlow;
  teams: { home: string; away: string };
  labels: readonly Label[];
  assignments: ReadonlyMap<string, ReadonlySet<string>>;
  statusOf: (key: string) => CollectStatus;
  targetName: string | null;
  /** The play whose label picker is open, by key. */
  labelPickerFor: string | null;
  renderLabelPicker: (play: TimedPlay) => ReactNode;
  followSignal: number;
  /** A row to bring to the top of the list: the quarter or the marker a key jumped to. */
  reveal: { key: string; nonce: number } | null;
  /** Where the list was left on an earlier visit; null opens it following playback. */
  restoreScroll: { top: number; following: boolean } | null;
  /** Called once, on the way out, with where the list was. */
  onLeave: (scroll: { top: number; following: boolean }) => void;
  /** A click or Return on a row: plain plays it, `toggle` (⌘) and `shift` change the selection. */
  onPress: (play: TimedPlay, mods: { shift: boolean; toggle: boolean }) => void;
  onAdd: (play: TimedPlay, anchor: HTMLElement) => void;
  onRemove: (play: TimedPlay) => void;
  onLabel: (play: TimedPlay) => void;
  onMarker: (row: MarkerRow) => void;
  onClearFilters: () => void;
  /** A play's menu (right-click), as `ContextMenuContent`; `anchor` is its row. Without it, no menu. */
  rowMenu?: (play: TimedPlay, anchor: HTMLElement) => ReactNode;
  /** Something is selected: every row shows its check. */
  selecting: boolean;
  /** The coach's own clips among the plays (docs/custom-clips.md): how each reads, and what its row does. */
  custom?: {
    words: (clip: TimedCustomClip) => { clock: string; title: string; titleIsLabels: boolean; length: string; keyPlay: PlayByPlayEvent | null };
    onPress: (clip: TimedCustomClip, mods: { shift: boolean; toggle: boolean }) => void;
    onAdd: (clip: TimedCustomClip, anchor: HTMLElement) => void;
    onRemove: (clip: TimedCustomClip) => void;
    onLabel: (clip: TimedCustomClip) => void;
    renderLabelPicker: (clip: TimedCustomClip) => ReactNode;
    menu: (clip: TimedCustomClip, anchor: HTMLElement) => ReactNode;
  };
  /** The list is filtered to the coach's own clips (Kind is Your clips): an empty one says so. */
  yoursOnly?: boolean;
}) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [following, setFollowing] = useState(restoreScroll ? restoreScroll.following : true);
  const [away, setAway] = useState<"up" | "down" | null>(null);
  const ownScrollUntil = useRef(0);
  /** Where the list was at its last scroll: on the way out the list is already gone from the page. */
  const lastScroll = useRef(restoreScroll ? { ...restoreScroll } : { top: 0, following: true });
  const onLeaveRef = useRef(onLeave);
  onLeaveRef.current = onLeave;
  const reduced = useReducedMotionSafe();
  /** The play (or clip) the menu is open on, and its row. */
  const [menuFor, setMenuFor] = useState<{ play: TimedPlay; anchor: HTMLElement } | { clip: TimedCustomClip; anchor: HTMLElement } | null>(null);
  const menuKey = menuFor ? ("play" in menuFor ? menuFor.play.key : menuFor.clip.key) : null;

  const playByKey = useMemo(() => {
    const out = new Map<string, TimedPlay>();
    for (const row of rows) if (row.kind === "play") out.set(row.key, row.play);
    return out;
  }, [rows]);
  const clipByKey = useMemo(() => {
    const out = new Map<string, TimedCustomClip>();
    for (const row of rows) if (row.kind === "custom") out.set(row.key, row.clip);
    return out;
  }, [rows]);

  /** A right-click on a play or a clip opens its menu; anywhere else in the list (a marker, a header, empty space) none opens. */
  function onContextMenu(e: MouseEvent) {
    const el = (e.target as Element).closest<HTMLElement>("[data-row-key]");
    const key = el?.dataset.rowKey ?? "";
    const play = el ? playByKey.get(key) : undefined;
    const clip = el && !play ? clipByKey.get(key) : undefined;
    if (el && play && rowMenu) {
      setMenuFor({ play, anchor: el });
      return;
    }
    if (el && clip && custom) {
      setMenuFor({ clip, anchor: el });
      return;
    }
    e.preventDefault();
  }

  // The listed teams' codes, which size the rows' team column alike.
  const teamCodes = useMemo(() => {
    if (!showTeam) return null;
    const codes = new Set<string>();
    for (const row of rows) {
      const code = row.kind === "play" ? teamCode(row.play.event) : null;
      if (code) codes.add(code);
    }
    return [...codes];
  }, [rows, showTeam]);

  const pointBy = useMemo(() => new Map<number, ScorePoint>(flow.points.map((p) => [p.eventId, p])), [flow]);

  // Each labelled play's labels as one array that stays the same between renders, so its row isn't drawn again.
  const labelsByKey = useMemo(() => {
    const byId = new Map(labels.map((l) => [l.id, l]));
    const out = new Map<string, Label[]>();
    for (const [key, ids] of assignments) {
      const list = [...ids].map((id) => byId.get(id)).filter((l): l is Label => !!l);
      if (list.length > 0) out.set(key, list.sort((a, b) => a.name.localeCompare(b.name)));
    }
    return out;
  }, [labels, assignments]);

  const rowOf = useCallback(
    (key: string) => scrollerRef.current?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(key)}"]`) ?? null,
    [],
  );

  /** Where the current row is against the list's window: above it, below it, or in view. */
  const whereIsActive = useCallback((): "up" | "down" | null => {
    const scroller = scrollerRef.current;
    const row = activeKey ? rowOf(activeKey) : null;
    if (!scroller || !row) return null;
    const box = scroller.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    if (r.bottom < box.top + HEADER_PX) return "up";
    if (r.top > box.bottom) return "down";
    return null;
  }, [activeKey, rowOf]);

  const bringIntoView = useCallback(
    (smooth: boolean) => {
      const scroller = scrollerRef.current;
      const row = activeKey ? rowOf(activeKey) : null;
      if (!scroller || !row) return;
      setAway(null);
      // Clear of the header with room below: the list stays where it is, so a quarter that was just
      // brought to the top keeps its header there when its first play starts.
      const box = scroller.getBoundingClientRect();
      const r = row.getBoundingClientRect();
      if (r.top >= box.top + HEADER_PX && r.bottom <= box.bottom - LOOKAHEAD_PX) return;
      ownScrollUntil.current = performance.now() + OWN_SCROLL_MS;
      row.scrollIntoView({ block: "nearest", behavior: smooth && !reduced ? "smooth" : "auto" });
    },
    [activeKey, rowOf, reduced],
  );

  // Follow playback; when not following, keep the pill pointing the right way.
  useEffect(() => {
    if (following) bringIntoView(true);
    else setAway(whereIsActive());
  }, [activeKey, rows, following, bringIntoView, whereIsActive]);

  // A seek from anywhere means "show me that". Only a new one: a list brought back where it was left isn't sent back to now.
  const seenSignal = useRef(followSignal);
  useEffect(() => {
    if (followSignal === seenSignal.current) return;
    seenSignal.current = followSignal;
    setFollowing(true);
  }, [followSignal]);

  // Back where it was left: put there before the first paint, and the scroll that causes isn't the coach's.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!restoreScroll || restoreScroll.following) return;
    // Nothing listed (the filters match no play): there is no place to go back to, so the list follows once it has rows.
    if (!scroller) {
      setFollowing(true);
      return;
    }
    scroller.scrollTop = restoreScroll.top;
    ownScrollUntil.current = performance.now() + OWN_SCROLL_GRACE_MS;
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    lastScroll.current.following = following;
  }, [following]);

  useEffect(() => () => onLeaveRef.current({ ...lastScroll.current }), []);

  // A jump to a quarter or a marker shows that row, whether or not a play is current there yet.
  useEffect(() => {
    if (!reveal) return;
    const scroller = scrollerRef.current;
    const row = rowOf(reveal.key);
    if (!scroller || !row) return;
    // A period header is sticky: once the list has passed it, it sits at the top wherever the list is, so
    // its own position says "already here" for every earlier period. The row after it is where the period starts.
    const header = reveal.key.startsWith("period:");
    const anchor = header ? row.nextElementSibling : row;
    if (!(anchor instanceof HTMLElement)) return;
    const top = anchor.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    ownScrollUntil.current = performance.now() + OWN_SCROLL_MS;
    // Under the sticky header; a marker keeps a little air above it.
    scroller.scrollTo({ top: Math.max(0, top - HEADER_PX - (header ? 0 : 4)), behavior: reduced ? "auto" : "smooth" });
    // The nonce is the request; the key alone repeats when the same quarter is asked for twice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal?.nonce]);

  // Where the current row is, read once a frame at most while the list scrolls (the reading is a layout): a scroll
  // can send several events a frame.
  const scrollRaf = useRef(0);
  const whereRef = useRef(whereIsActive);
  whereRef.current = whereIsActive;
  useEffect(() => () => cancelAnimationFrame(scrollRaf.current), []);
  function onScroll() {
    const now = performance.now();
    if (scrollerRef.current) lastScroll.current.top = scrollerRef.current.scrollTop;
    if (now < ownScrollUntil.current) {
      // One of the list's own scrolls, still under way: a long one outlasts the first estimate.
      ownScrollUntil.current = Math.max(ownScrollUntil.current, now + OWN_SCROLL_GRACE_MS);
      return;
    }
    if (scrollRaf.current) return;
    scrollRaf.current = requestAnimationFrame(() => {
      scrollRaf.current = 0;
      const where = whereRef.current();
      setAway(where);
      // Scrolled away: stop following. Scrolled back to the current row: follow again.
      setFollowing(where === null);
    });
  }

  if (rows.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 px-6 py-10 text-center">
        {yoursOnly ? (
          <>
            <p className="text-headline">No clips of your own yet</p>
            <p className="text-callout text-muted-foreground">Press C on any stretch of the game to clip it, then Save.</p>
            <Button variant="outline" size="sm" className="mt-3" onClick={onClearFilters}>
              Clear filters
            </Button>
          </>
        ) : hasPlays ? (
          <>
            <p className="text-headline">No plays match</p>
            <p className="text-callout text-muted-foreground">Try another moment, or clear the filters.</p>
            <Button variant="outline" size="sm" className="mt-3" onClick={onClearFilters}>
              Clear filters
            </Button>
          </>
        ) : (
          <>
            <p className="text-headline">No play-by-play</p>
            <p className="text-callout text-muted-foreground">The league recorded no plays for this game.</p>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="@container relative flex min-h-0 flex-1 flex-col">
      <ContextMenu onOpenChange={(open) => !open && setMenuFor(null)}>
        <ContextMenuTrigger asChild>
          <div
            ref={scrollerRef}
            role="list"
            aria-label="Plays"
            {...listSelecting(selecting)}
            onScroll={onScroll}
            onContextMenu={onContextMenu}
            // A press with the mouse doesn't take the keyboard's focus: every key works from anywhere in the view,
            // and a row left holding it would wear the focus ring from the next key press on, long after the game
            // has moved past it, like a second selection. It still ends typing in a field, as a click outside one
            // does. (The timeline's track does the same.) Tab still reaches the rows, and shows its ring there.
            onMouseDown={(e) => {
              const target = e.target as Element;
              // Only a press on a row of the list itself: the label picker is a portal, and a press in its field
              // bubbles here through React.
              if (e.button !== 0 || !e.currentTarget.contains(target) || !target.closest("[data-row-key]")) return;
              e.preventDefault();
              if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
            }}
            // Room for the selection's pill under the last row, as in the editor.
            className={cn(LIST_GROUP, "min-h-0 flex-1 overflow-y-auto", "pb-4")}
          >
            {rows.map((row) => {
              if (row.kind === "play") {
                const e = row.play.event;
                const point = pointBy.get(e.eventId);
                const active = row.key === activeKey;
                return (
                  <GamePlayRow
                    key={row.key}
                    play={row.play}
                    active={active}
                    selected={selected.has(row.key)}
                    inClip={inClip?.has(row.key) ?? false}
                    playing={active && playing}
                    teamCodes={teamCodes}
                    // The flow's own point, the same object from render to render: a new one would draw the row again.
                    score={point ?? null}
                    scored={point?.team ?? null}
                    labels={labelsByKey.get(row.key) ?? NO_LABELS}
                    collect={statusOf(row.key)}
                    targetName={targetName}
                    menuOpen={menuKey === row.key}
                    labelPicker={labelPickerFor === row.key ? renderLabelPicker(row.play) : null}
                    onPress={onPress}
                    onAdd={onAdd}
                    onRemove={onRemove}
                    onLabel={onLabel}
                  />
                );
              }
              if (row.kind === "custom") {
                if (!custom) return null;
                const active = row.key === activeKey;
                const words = custom.words(row.clip);
                return (
                  <GameCustomRow
                    key={row.key}
                    clip={row.clip}
                    clock={words.clock}
                    title={words.title}
                    titleIsLabels={words.titleIsLabels}
                    length={words.length}
                    people={customClipPeopleWords(row.clip.clip.players)}
                    keyPlay={words.keyPlay}
                    teamCodes={teamCodes}
                    active={active}
                    selected={selected.has(row.key)}
                    playing={active && playing}
                    labels={labelsByKey.get(row.key) ?? NO_LABELS}
                    collect={statusOf(row.key)}
                    targetName={targetName}
                    menuOpen={menuKey === row.key}
                    labelPicker={labelPickerFor === row.key ? custom.renderLabelPicker(row.clip) : null}
                    onPress={custom.onPress}
                    onAdd={custom.onAdd}
                    onRemove={custom.onRemove}
                    onLabel={custom.onLabel}
                  />
                );
              }
              if (row.kind === "period") {
                return (
                  <div
                    key={row.key}
                    data-row-key={row.key}
                    className="sticky top-0 z-20 flex h-7 items-center gap-2 bg-background/90 px-3 text-subheadline backdrop-blur-md"
                  >
                    <span className="font-semibold">{periodLabel(row.period)}</span>
                    {row.score && (
                      <span className="nums text-muted-foreground">
                        {row.score.home}–{row.score.away}
                      </span>
                    )}
                    <span className="ml-auto nums text-muted-foreground">
                      {[
                        row.plays > 0 || row.clips === 0 ? `${row.plays} ${row.plays === 1 ? "play" : "plays"}` : null,
                        row.clips > 0 ? `${row.clips} ${row.clips === 1 ? "clip" : "clips"}` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </div>
                );
              }
              return (
                <button
                  key={row.key}
                  type="button"
                  data-row-key={row.key}
                  onClick={() => onMarker(row)}
                  className={cn(
                    "flex h-7 w-full items-center gap-2 px-3 text-subheadline text-muted-foreground outline-none transition-colors duration-100 hover:bg-fill-1 hover:text-foreground active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection",
                    // Out of view it skips its layout and paint, as the rows do (offscreenRowClass).
                    "[content-visibility:auto] [contain-intrinsic-size:auto_28px]",
                    row.kind === "period_end" && "mt-1 mb-2",
                  )}
                >
                  <span className="h-px flex-1 bg-separator" aria-hidden />
                  <span className="shrink-0 nums">{markerText(row, teams)}</span>
                  <span className="h-px flex-1 bg-separator" aria-hidden />
                </button>
              );
            })}
          </div>
        </ContextMenuTrigger>
        {menuFor && ("play" in menuFor ? rowMenu?.(menuFor.play, menuFor.anchor) : custom?.menu(menuFor.clip, menuFor.anchor))}
      </ContextMenu>
      <AnimatePresence>
        {!following && away && (
          <motion.div
            key="jump"
            variants={riseVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            className={cn("pointer-events-none absolute inset-x-0 z-30 flex justify-center bottom-3")}
          >
            <button
              type="button"
              onClick={() => {
                setFollowing(true);
                bringIntoView(true);
              }}
              className="pointer-events-auto flex h-7 items-center gap-1.5 rounded-full bg-material-popover px-3 text-subheadline font-medium shadow-menu outline-none backdrop-blur-xl transition-[background-color,transform] duration-100 hover:bg-fill-2 active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-selection"
            >
              {away === "up" ? <ArrowUp className="size-3.5" /> : <ArrowDown className="size-3.5" />}
              Jump to now
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});

/** A row between the plays that marks a moment of the game: a timeout, a run, a period's end. */
export type MarkerRow = Exclude<GameRow, { kind: "play" } | { kind: "period" } | { kind: "custom" }>;

/** A marker row in words: "Timeout · AIK · 03:58 · 54–51", "Run · AIK 10–0", "Half-time · 41–38". */
export function markerText(row: MarkerRow, teams: { home: string; away: string }): string {
  const teamName = (n: 1 | 2 | null) => (n === 1 ? teams.home : n === 2 ? teams.away : null);
  if (row.kind === "timeout") {
    const t = row.timeout;
    const score = t.scoreHome !== null && t.scoreAway !== null ? `${t.scoreHome}–${t.scoreAway}` : null;
    return [t.kind === "officials" ? "Officials’ timeout" : "Timeout", teamName(t.teamNumber), t.clock || null, score].filter(Boolean).join(" · ");
  }
  if (row.kind === "run") return `Run · ${teamName(row.run.team)} ${row.run.points}–0`;
  const score = row.score ? `${row.score.home}–${row.score.away}` : null;
  const what = row.final ? "Final score" : row.half ? "Half-time" : `End of ${periodLabel(row.period)}`;
  return [what, score].filter(Boolean).join(" · ");
}
