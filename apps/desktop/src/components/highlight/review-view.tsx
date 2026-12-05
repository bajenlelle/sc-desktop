/**
 * The highlight editor's Review view (2026-12-05): the plays in the video as a list beside the preview, more of the
 * subject's best plays to add, and three switches. Everything edits the same project as the timeline view; the page
 * (pages/highlight-project.tsx) owns the state and the preview, which stays where it is when the view changes.
 *
 * A row selects its clip and puts the playhead on it. It moves by dragging (the editor's list drag,
 * editor/use-list-drag.ts), by ⌥↑ / ⌥↓ (the page's keys) or from its menu; it goes with its ×, its menu or Delete.
 * The menu is the row's ⋯ (on hover or focus) and its right-click menu, the same items in both.
 */
import { useEffect, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Crosshair, Loader2, MoreHorizontal, Plus, Type, X } from "lucide-react";
import { moveBlock } from "@scoutable/shared/lib/clip-groups";
import { useListDrag } from "@/components/editor/use-list-drag";
import { formatLength } from "@/components/highlight/highlight-parts";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { GroupedList } from "@/components/ui/group";
import { Switch } from "@/components/ui/switch";
import { useHighlightStill, type StillRequest } from "@/lib/highlight-stills";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { ALT_KEY_NAME, IS_MACOS } from "@/lib/platform";
import { cn } from "@/lib/utils";

export interface ReviewRow {
  id: string;
  kind: "clip" | "card";
  name: string;
  /** Where it is in its game ("Q1 05:32", and the game when the video has several), or what the card is. */
  detail: string | null;
  /** How long it plays in the video. */
  seconds: number;
  /** The clip's still, in the video's shape. */
  still: StillRequest | null;
  /** The 9:16 window, said only while it's working or wants a look. */
  framing: { label: string; attention: boolean; busy: boolean } | null;
  /** Its window can be framed by hand: a 9:16 clip whose video is here. */
  canFrame: boolean;
  /** Its game's video isn't on this computer: it's left out of the video. */
  missing: boolean;
}

export interface ReviewMoreRow {
  key: string;
  name: string;
  detail: string;
}

export interface ReviewSettings {
  labels: boolean;
  /** The best play's replay; null when the video has no clip to replay. */
  replay: boolean | null;
  sound: boolean;
}

const UP = IS_MACOS ? "⌥↑" : `${ALT_KEY_NAME}+↑`;
const DOWN = IS_MACOS ? "⌥↓" : `${ALT_KEY_NAME}+↓`;
const DELETE = IS_MACOS ? "⌫" : "Del";

export function ReviewPanel({
  title,
  rows,
  clips,
  seconds,
  vertical,
  selected,
  playing,
  onSelect,
  onRemove,
  onMove,
  onReorder,
  onFraming,
  moreTitle,
  more,
  onAdd,
  settings,
  replayLabel,
  onLabels,
  onReplay,
  onSound,
  onFollowAll,
}: {
  /** "In your video", or "In the video" for a coach's. */
  title: string;
  rows: ReviewRow[];
  clips: number;
  /** The whole video's length, replays and the end card counted. */
  seconds: number;
  vertical: boolean;
  selected: string | null;
  /** The item playing, a replay counted as its clip. */
  playing: string | null;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, by: -1 | 1) => void;
  onReorder: (ids: string[]) => void;
  onFraming: (id: string) => void;
  moreTitle: string;
  more: ReviewMoreRow[];
  onAdd: (key: string) => void;
  settings: ReviewSettings;
  /** "Your best play again, slowed down", or "The best play again, slowed down". */
  replayLabel: string;
  onLabels: (on: boolean) => void;
  onReplay: (on: boolean) => void;
  onSound: (on: boolean) => void;
  /** A playlist's video in 9:16: every clip's window follows its player (one framing each, asked for). */
  onFollowAll?: (() => void) | null;
}) {
  const reduced = useReducedMotionSafe();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const ids = rows.map((r) => r.id);
  const idsRef = useRef(ids);
  idsRef.current = ids;
  const drag = useListDrag({
    listRef,
    sidebarRef: scrollRef,
    reducedMotion: reduced,
    noDragSelector: "[data-no-drag]",
    keepFocus: true,
    holdOutside: true,
    quietCard: true,
    canStart: () => idsRef.current.length > 1,
    blockFor: (key) => [key],
    snapGap: (gap) => gap,
    onTarget: () => {},
    onDrop: ({ gap, anchorKey }) => {
      const current = idsRef.current;
      const from = current.indexOf(anchorKey);
      if (from < 0) return;
      const order = moveBlock(current, [from], gap);
      if (order.join("\n") !== current.join("\n")) onReorder(order);
    },
    onDropOnPlaylist: () => {},
    onEnd: () => {},
  });

  // The selected row in view: one chosen with ↑ ↓ or added from below may be off the column's edge.
  useEffect(() => {
    if (!selected) return;
    listRef.current?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(selected)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const rowTransition = reduced ? { duration: 0 } : springs.standard;
  const count = clips === 1 ? "1 play" : `${clips} plays`;

  return (
    <div ref={scrollRef} className="flex h-full min-h-0 flex-col gap-6 overflow-y-auto px-3 pt-3 pb-6" data-review>
      <section aria-label={title}>
        <div className="flex items-baseline justify-between gap-3 px-2 pb-2">
          <h2 className="text-headline text-foreground">{title}</h2>
          <span className="text-callout text-muted-foreground nums">
            {count} · {formatLength(seconds)}
          </span>
        </div>
        {rows.length === 0 ? (
          <p className="px-2 py-4 text-callout text-muted-foreground">No plays in the video yet. Add one from below.</p>
        ) : (
          <ul ref={listRef} className="flex flex-col" aria-label="Plays in the video">
            <AnimatePresence initial={false}>
              {rows.map((row, index) => (
                <motion.li
                  key={row.id}
                  data-row-key={row.id}
                  transition={rowTransition}
                  initial={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                  onPointerDown={(e) => drag.onRowPointerDown(e, row.id)}
                  className="shrink-0 pb-0.5"
                >
                  <ReviewRowView
                    row={row}
                    vertical={vertical}
                    first={index === 0}
                    last={index === rows.length - 1}
                    selected={row.id === selected}
                    playing={row.id === playing}
                    onSelect={() => onSelect(row.id)}
                    onRemove={() => onRemove(row.id)}
                    onMove={(by) => onMove(row.id, by)}
                    onFraming={() => onFraming(row.id)}
                  />
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        )}
      </section>

      {more.length > 0 && (
        <section aria-label={moreTitle}>
          <h2 className="px-2 pb-2 text-headline text-foreground">{moreTitle}</h2>
          <ul className="flex flex-col">
            {more.map((m) => (
              <li key={m.key}>
                <button
                  type="button"
                  aria-label={`Add ${m.name}, ${m.detail}`}
                  onClick={() => onAdd(m.key)}
                  className="group flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left outline-none transition-[background-color,transform] duration-100 hover:bg-fill-1 active:scale-[0.99] active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-selection"
                >
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-fill-2 text-foreground transition-colors duration-100 group-hover:bg-fill-3 [&_svg]:size-3.5">
                    <Plus />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm text-foreground">{m.name}</span>
                  <span className="shrink-0 text-callout text-muted-foreground nums">{m.detail}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-label="Video settings" className="px-1">
        <GroupedList>
          <SettingRow label="Text on plays" description="The play and the time on each clip" checked={settings.labels} onChange={onLabels} />
          <SettingRow
            label="Slow-mo replay"
            description={replayLabel}
            checked={settings.replay ?? false}
            disabled={settings.replay === null}
            onChange={onReplay}
          />
          <SettingRow label="Game sound" checked={settings.sound} onChange={onSound} />
        </GroupedList>
        {onFollowAll && (
          <div className="flex items-center justify-between gap-3 px-3 pt-3">
            <span className="text-callout text-muted-foreground">The clips are centred. Each can follow its player.</span>
            <Button variant="outline" size="sm" onClick={onFollowAll}>
              Follow the players
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}

function SettingRow({ label, description, checked, disabled, onChange }: {
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  // The whole row is the switch's label: a click anywhere on it switches.
  return (
    <label className={cn("flex min-h-11 items-center gap-3 px-4 py-2", disabled && "opacity-50")}>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm text-foreground">{label}</span>
        {description && <span className="text-callout text-muted-foreground">{description}</span>}
      </span>
      <Switch checked={checked} disabled={disabled} onCheckedChange={onChange} aria-label={label} />
    </label>
  );
}

function ReviewRowView({ row, vertical, first, last, selected, playing, onSelect, onRemove, onMove, onFraming }: {
  row: ReviewRow;
  vertical: boolean;
  first: boolean;
  last: boolean;
  selected: boolean;
  playing: boolean;
  onSelect: () => void;
  onRemove: () => void;
  onMove: (by: -1 | 1) => void;
  onFraming: () => void;
}) {
  const items = {
    up: { label: "Move up", shortcut: UP, disabled: first, run: () => onMove(-1) },
    down: { label: "Move down", shortcut: DOWN, disabled: last, run: () => onMove(1) },
  };
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          data-drag-face
          role="button"
          tabIndex={0}
          aria-label={`${row.name}${row.detail ? `, ${row.detail}` : ""}`}
          aria-pressed={selected}
          data-review-row={row.kind}
          data-selected={selected ? "true" : undefined}
          onClick={(e) => {
            // The keys follow the row clicked: ⌥↑ / ⌥↓ and Delete act on it, not on a menu button that kept the focus.
            e.currentTarget.focus({ preventScroll: true });
            onSelect();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.altKey) {
              e.preventDefault();
              onSelect();
            }
          }}
          className={cn(
            "group flex w-full items-center gap-3 rounded-lg p-1.5 pr-2 text-left outline-none transition-[background-color,transform] duration-100 active:scale-[0.995] focus-visible:ring-2 focus-visible:ring-selection",
            selected ? "bg-row-selected hover:bg-row-selected-hover" : "hover:bg-fill-1 active:bg-fill-2",
          )}
        >
          <Thumb row={row} vertical={vertical} playing={playing} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-sm font-medium text-foreground">{row.name}</span>
            {row.missing ? (
              <span className="truncate text-callout text-warning">Video not on this computer</span>
            ) : (
              row.detail && <span className="truncate text-callout text-muted-foreground nums">{row.detail}</span>
            )}
            {row.framing && !row.missing && (
              <button
                type="button"
                data-no-drag
                tabIndex={-1}
                disabled={!row.canFrame}
                onClick={(e) => {
                  e.stopPropagation();
                  onFraming();
                }}
                className={cn(
                  "mt-0.5 inline-flex w-fit max-w-full items-center gap-1 rounded-md px-1.5 text-[11px] leading-[18px] font-medium transition-colors duration-100 disabled:cursor-default",
                  row.framing.attention ? "bg-warning/15 text-foreground hover:bg-warning/25" : "bg-fill-1 text-muted-foreground hover:bg-fill-2",
                )}
                data-review-framing={row.framing.attention ? "check" : row.framing.busy ? "busy" : "note"}
              >
                {row.framing.busy ? <Loader2 className="size-3 shrink-0 animate-spin motion-reduce:animate-none" /> : <Crosshair className="size-3 shrink-0" />}
                <span className="truncate">{row.framing.label}</span>
              </button>
            )}
          </span>
          {/* The length, right-aligned as the plays below; on hover or focus the row's buttons take its place. */}
          <span className="relative flex h-6 min-w-12 shrink-0 items-center justify-end">
          <span className="text-callout text-muted-foreground nums transition-opacity duration-100 group-focus-within:opacity-0 group-hover:opacity-0 group-has-[[data-state=open]]:opacity-0">{formatLength(row.seconds)}</span>
          <span className="absolute inset-y-0 right-0 flex items-center opacity-0 transition-opacity duration-100 group-focus-within:opacity-100 group-hover:opacity-100 has-[[data-state=open]]:opacity-100">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  data-no-drag
                  aria-label={`More for ${row.name}`}
                  className={rowButton}
                  onKeyDown={(e) => {
                    // ⌥↑ / ⌥↓ move the row, as everywhere in the list; the menu opens on a plain ↓.
                    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                      e.preventDefault();
                      e.stopPropagation();
                      onMove(e.key === "ArrowUp" ? -1 : 1);
                    }
                  }}
                >
                  <MoreHorizontal />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {(["up", "down"] as const).map((k) => (
                  <DropdownMenuItem key={k} disabled={items[k].disabled} onSelect={items[k].run}>
                    {items[k].label}
                    <DropdownMenuShortcut>{items[k].shortcut}</DropdownMenuShortcut>
                  </DropdownMenuItem>
                ))}
                {row.canFrame && <DropdownMenuItem onSelect={onFraming}>Edit framing…</DropdownMenuItem>}
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-destructive focus:bg-destructive/10 focus:text-destructive" onSelect={onRemove}>
                  Remove
                  <DropdownMenuShortcut>{DELETE}</DropdownMenuShortcut>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <button
              type="button"
              data-no-drag
              aria-label={`Remove ${row.name}`}
              onClick={(e) => {
                e.stopPropagation();
                onRemove();
              }}
              className={rowButton}
            >
              <X />
            </button>
          </span>
          </span>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {(["up", "down"] as const).map((k) => (
          <ContextMenuItem key={k} disabled={items[k].disabled} onSelect={items[k].run}>
            {items[k].label}
            <DropdownMenuShortcut>{items[k].shortcut}</DropdownMenuShortcut>
          </ContextMenuItem>
        ))}
        {row.canFrame && <ContextMenuItem onSelect={onFraming}>Edit framing…</ContextMenuItem>}
        <ContextMenuSeparator />
        <ContextMenuItem className="text-destructive focus:bg-destructive/10 focus:text-destructive" onSelect={onRemove}>
          Remove
          <DropdownMenuShortcut>{DELETE}</DropdownMenuShortcut>
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

const rowButton =
  "flex size-6 items-center justify-center rounded-md text-muted-foreground outline-none transition-[background-color,color,transform] duration-100 hover:bg-fill-2 hover:text-foreground active:scale-90 active:bg-fill-3 focus-visible:ring-2 focus-visible:ring-selection [&_svg]:size-3.5";

function Thumb({ row, vertical, playing }: { row: ReviewRow; vertical: boolean; playing: boolean }) {
  const still = useHighlightStill(row.still);
  return (
    <span className={cn("relative block shrink-0 overflow-hidden rounded-md bg-black", vertical ? "h-16 w-9" : "h-9 w-16")}>
      {row.kind === "card" ? (
        <span className="absolute inset-0 flex items-center justify-center bg-[#161b24] text-white/70 [&_svg]:size-3.5">
          <Type />
        </span>
      ) : (
        still && <img src={still} alt="" draggable={false} className={cn("absolute inset-0 size-full object-cover", row.missing && "opacity-40")} />
      )}
      {playing && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-primary" data-review-playing />}
    </span>
  );
}
