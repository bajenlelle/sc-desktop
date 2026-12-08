/**
 * Pieces the Highlights pages share: what a play is called on a tile, "Who are you?" and a coach's choice of player
 * (searched by name or number, with photos), and the finished video.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { AnimatePresence, motion } from "framer-motion";
import { toast } from "sonner";
import { Check, ChevronRight, Smartphone, Users } from "lucide-react";
import type { GamePlayer } from "@scoutable/shared/lib/highlight-games";
import type { HighlightCandidate } from "@scoutable/shared/lib/highlight-picks";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PlayerPhoto } from "@/components/report/player-photo";
import { usePlayerPhotos } from "@/components/report/use-player-photos";
import { SearchField } from "@/components/ui/search-field";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { streamFileSrc } from "@/lib/stream";
import { cn } from "@/lib/utils";

/** "Dunk", "3PT", "Steal + dunk": what the play is, as a tile label. */
export function playName(c: HighlightCandidate): string {
  const shot = c.kind === "dunk" ? "Dunk" : c.kind === "three" ? "3PT" : c.kind === "two" ? "2PT" : c.kind === "block" ? "Block" : "Steal";
  const name = c.events.length > 1 ? `Steal + ${shot.toLowerCase()}` : shot;
  return c.andOne ? `${name} and one` : name;
}

export function scoreLine(c: HighlightCandidate): string | null {
  const e = c.anchor;
  return e.scoreHome != null && e.scoreAway != null ? `${e.scoreHome}–${e.scoreAway}` : null;
}

export function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** "34 s", "1:12". */
export function formatLength(seconds: number): string {
  const s = Math.round(seconds);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** What's typed in a player search: a number ("7", "#7") finds that shirt; anything else, names that contain it. */
function playerQuery(raw: string): { searching: boolean; number: string | null; text: string } {
  const t = raw.trim();
  const number = /^#?\d{1,3}$/.test(t) ? t.replace("#", "") : null;
  return { searching: t !== "", number, text: fold(t) };
}

/** Lower case without accents, so "astrom" finds "Åström". */
const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

function matchesQuery(p: GamePlayer, q: ReturnType<typeof playerQuery>): boolean {
  if (!q.searching) return true;
  if (q.number !== null) return p.number === q.number;
  return fold(p.name).includes(q.text) || fold(`#${p.number ?? ""} ${p.name}`).includes(q.text);
}

const countOf = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** "5 games · 23 plays". */
export const gamesAndPlays = (p: GamePlayer) => `${countOf(p.games, "game", "games")} · ${p.plays === 0 ? "no plays" : countOf(p.plays, "play", "plays")}`;

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

/**
 * A player's face: their roster photo with the number as a badge, or without one, the number large in a tinted
 * circle (their initials when the feed has no number).
 */
function PlayerAvatar({ player, photoKey, px }: { player: GamePlayer; photoKey: string | undefined; px: number }) {
  const fallback = (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center rounded-full bg-fill-2 font-semibold text-foreground ring-1 ring-foreground/10 nums"
      style={{ width: px, height: px, fontSize: Math.round(px * 0.4), letterSpacing: "-0.02em" }}
    >
      {player.number ?? initials(player.name)}
    </span>
  );
  return <PlayerPhoto photoKey={photoKey} px={px} badge={player.number} fallback={fallback} />;
}

/** The arrow keys over a list shown as a grid of cards and then rows, with the ring on `active`. */
function moveActive(key: string, ids: readonly string[], active: number, gridCount: number, cols: number): number | null {
  if (ids.length === 0) return null;
  if (active < 0) return key === "ArrowUp" ? ids.length - 1 : 0;
  const inGrid = active < gridCount;
  const last = ids.length - 1;
  switch (key) {
    case "ArrowLeft":
      return inGrid ? Math.max(0, active - 1) : null;
    case "ArrowRight":
      return inGrid ? Math.min(gridCount - 1, active + 1) : null;
    case "ArrowDown":
      if (!inGrid) return Math.min(last, active + 1);
      if (active + cols < gridCount) return active + cols;
      // Under the cards: the rows below; above a gap in the last row of cards, its last card.
      if (gridCount <= last) return gridCount;
      return Math.floor(active / cols) < Math.floor((gridCount - 1) / cols) ? gridCount - 1 : active;
    case "ArrowUp":
      if (!inGrid) return active === gridCount ? Math.max(0, gridCount - 1) : Math.max(0, active - 1);
      return active - cols >= 0 ? active - cols : active;
    default:
      return null;
  }
}

/** How many columns a CSS grid lays out now. */
function gridColumns(el: HTMLElement | null): number {
  if (!el) return 1;
  return Math.max(1, getComputedStyle(el).gridTemplateColumns.split(" ").filter(Boolean).length);
}

/** Who the account is: picked once, from everyone in the space's games. Their own team first, as cards. */
export function PlayerPicker({ players, ownTeam, onPick, onCancel }: {
  players: GamePlayer[];
  /** The team in most of the games (`ownTeamGuess`); null when the games can't tell, and every team is listed alike. */
  ownTeam: string | null;
  onPick: (p: GamePlayer) => Promise<void>;
  onCancel?: () => void;
}) {
  const listId = useId();
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState<string | null>(null);
  const [othersOpen, setOthersOpen] = useState(false);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotionSafe();
  const photos = usePlayerPhotos(useMemo(() => players.map((p) => p.personId), [players]));
  const q = playerQuery(query);

  const shown = players.filter((p) => matchesQuery(p, q));
  // The own team as cards, the rest folded under Other teams. When the games can't tell which team is the account's,
  // everyone is a row under their team's name, all open.
  const cards = ownTeam ? shown.filter((p) => p.teamName === ownTeam) : [];
  const others = ownTeam ? shown.filter((p) => p.teamName !== ownTeam) : [];
  const othersTotal = ownTeam ? players.filter((p) => p.teamName !== ownTeam).length : 0;
  const othersShown = othersOpen || q.searching;
  const teamRows = ownTeam ? [] : [...new Set(players.map((p) => p.teamName))].map((team) => ({ team, list: shown.filter((p) => p.teamName === team) })).filter((g) => g.list.length > 0);
  const order = ownTeam ? [...cards, ...(othersShown ? others : [])] : teamRows.flatMap((g) => g.list);
  const ids = order.map((p) => p.personId);

  // Typing puts the ring on the first match, so Return picks it.
  const typedFirst = q.searching ? (ids[0] ?? null) : null;
  const active = activeKey && ids.includes(activeKey) ? ids.indexOf(activeKey) : typedFirst ? 0 : -1;
  const optionId = (key: string) => `${listId}-${key}`;

  useEffect(() => {
    if (active >= 0) document.getElementById(optionId(ids[active]))?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- scroll when the ring moves
  }, [active, ids[active]]);

  const pick = async (p: GamePlayer) => {
    if (saving) return;
    setActiveKey(p.personId);
    setSaving(p.personId);
    try {
      await onPick(p);
    } catch {
      toast.error("Couldn't save who you are", { description: "Check your connection and pick yourself again." });
    } finally {
      setSaving(null);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      if (active >= 0) {
        e.preventDefault();
        void pick(order[active]);
      }
      return;
    }
    if (!e.key.startsWith("Arrow")) return;
    // Left and right move the caret in the text, except over the cards.
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !(active >= 0 && active < cards.length)) return;
    const cols = gridColumns(gridRef.current);
    const next = moveActive(e.key, ids, active, cards.length, cols);
    if (next === null) return;
    e.preventDefault();
    setActiveKey(ids[next]);
  };

  const option = (p: GamePlayer, index: number) => ({
    id: optionId(p.personId),
    role: "option" as const,
    "data-person-key": p.personId,
    "data-number": p.number ?? undefined,
    "aria-selected": index === active,
    "data-active": index === active || undefined,
    onClick: () => void pick(p),
    // The search field keeps the focus (and the keys) when one is clicked.
    onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
    onPointerMove: () => !saving && activeKey !== p.personId && active >= 0 && setActiveKey(p.personId),
  });

  let index = 0;
  return (
    <div className="flex w-full flex-col gap-4">
      <div className="px-1">
        <h2 className="text-title-3">Who are you?</h2>
        <p className="mt-1 text-sm text-muted-foreground">Pick yourself once. We find your plays in every game you import.</p>
      </div>
      <div className="relative">
        <SearchField
          autoFocus
          inputClassName="h-8 pr-24"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveKey(null);
          }}
          onKeyDown={onKeyDown}
          placeholder="Name or number"
          aria-label="Name or number"
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? optionId(ids[active]) : undefined}
        />
        <MatchCount n={q.searching ? shown.length : 0} />
      </div>

      <div id={listId} role="listbox" aria-label="Players" className="flex flex-col gap-6">
        {shown.length === 0 && <NoMatch query={query} number={q.number !== null} />}
        {cards.length > 0 && (
          <section role="group" aria-labelledby={`${listId}-own`}>
            <div className="flex items-baseline gap-2 px-1 pb-2">
              <h3 id={`${listId}-own`} className="text-headline text-foreground">Your team</h3>
              <span className="truncate text-callout text-muted-foreground">{ownTeam}</span>
            </div>
            <div ref={gridRef} className="grid grid-cols-[repeat(auto-fill,minmax(216px,1fr))] gap-2">
              {cards.map((p) => {
                const i = index++;
                return <PlayerCard key={p.personId} player={p} photoKey={photos.get(p.personId)} saving={saving === p.personId} dimmed={!!saving && saving !== p.personId} {...option(p, i)} />;
              })}
            </div>
          </section>
        )}
        {teamRows.map((g, gi) => (
          <section key={g.team} role="group" aria-labelledby={`${listId}-t${gi}`}>
            <h3 id={`${listId}-t${gi}`} className="truncate px-1 pb-2 text-headline text-foreground">{g.team}</h3>
            <div className="overflow-hidden rounded-window bg-card ring-1 ring-separator ring-inset">
              {g.list.map((p) => {
                const i = index++;
                return <PlayerRow key={p.personId} player={p} photoKey={photos.get(p.personId)} meta={gamesAndPlays(p)} saving={saving === p.personId} dimmed={!!saving && saving !== p.personId} {...option(p, i)} />;
              })}
            </div>
          </section>
        ))}

        {othersTotal > 0 && (others.length > 0 || !q.searching) && (
          <section role="group" aria-labelledby={`${listId}-others`}>
            <h3 id={`${listId}-others`} className="pb-2">
              <button
                type="button"
                aria-expanded={othersShown}
                disabled={q.searching}
                onClick={() => setOthersOpen((o) => !o)}
                className="-ml-1 inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 text-headline text-foreground outline-none transition-colors duration-100 hover:bg-fill-1 focus-visible:ring-2 focus-visible:ring-selection disabled:hover:bg-transparent"
              >
                <ChevronRight className={cn("size-3.5 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none", othersShown && "rotate-90")} aria-hidden />
                Other teams
                <span className="text-callout font-normal text-muted-foreground nums">{q.searching ? others.length : othersTotal}</span>
              </button>
            </h3>
            <AnimatePresence initial={false}>
              {othersShown && (
                <motion.div
                  key="others"
                  initial={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
                  animate={reduced ? { opacity: 1 } : { height: "auto", opacity: 1 }}
                  exit={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
                  transition={springs.standard}
                  className="overflow-hidden"
                >
                  <div className="overflow-hidden rounded-window bg-card ring-1 ring-separator ring-inset">
                    {others.map((p) => {
                      const i = index++;
                      return (
                        <PlayerRow key={p.personId} player={p} photoKey={photos.get(p.personId)} meta={`${p.teamName} · ${countOf(p.games, "game", "games")}`} saving={saving === p.personId} dimmed={!!saving && saving !== p.personId} {...option(p, i)} />
                      );
                    })}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </section>
        )}
      </div>
      {onCancel && <Button variant="ghost" className="self-start" onClick={onCancel}>Cancel</Button>}
    </div>
  );
}

/** "3 matches", inside the search field's right end while something matches. */
function MatchCount({ n, className }: { n: number; className?: string }) {
  return (
    <span aria-live="polite" className={cn("pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-callout text-muted-foreground nums", className)}>
      {n > 0 ? countOf(n, "match", "matches") : ""}
    </span>
  );
}

type OptionProps = {
  id: string;
  role: "option";
  "data-person-key": string;
  "data-number"?: string;
  "aria-selected": boolean;
  "data-active"?: true;
  onClick: () => void;
  onMouseDown: (e: React.MouseEvent) => void;
  onPointerMove: () => void;
};

/** The check that replaces a face while the pick is saved. */
function SavingMark({ px }: { px: number }) {
  return (
    <motion.span
      aria-hidden
      initial={{ scale: 0.6, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={springs.snappy}
      className="grid shrink-0 place-items-center rounded-full bg-primary text-primary-foreground"
      style={{ width: px, height: px }}
    >
      <Check className="size-1/2" strokeWidth={2.5} />
    </motion.span>
  );
}

/** One of your team: face, name, and how many games and plays. */
function PlayerCard({ player, photoKey, saving, dimmed, ...option }: { player: GamePlayer; photoKey: string | undefined; saving: boolean; dimmed: boolean } & OptionProps) {
  return (
    <div
      {...option}
      className={cn(
        "flex min-w-0 cursor-default items-center gap-3 rounded-window bg-card p-3 ring-1 ring-separator outline-none",
        "transition-[background-color,transform,opacity,box-shadow] duration-100 hover:bg-fill-1 active:scale-[0.98] active:bg-fill-2",
        "data-active:bg-fill-1 data-active:ring-2 data-active:ring-selection",
        dimmed && "pointer-events-none opacity-50",
      )}
    >
      {saving ? <SavingMark px={40} /> : <PlayerAvatar player={player} photoKey={photoKey} px={40} />}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-foreground">{player.name}</p>
        <p className="truncate text-callout text-muted-foreground nums">{saving ? "Saving…" : gamesAndPlays(player)}</p>
      </div>
    </div>
  );
}

/** A compact row: face, number, name, and a line after it. */
function PlayerRow({ player, photoKey, meta, saving, dimmed, ...option }: { player: GamePlayer; photoKey: string | undefined; meta: string; saving: boolean; dimmed: boolean } & OptionProps) {
  return (
    <div
      {...option}
      className={cn(
        "flex min-h-11 cursor-default items-center gap-3 border-b border-separator px-3 py-1.5 outline-none last:border-b-0",
        "transition-[background-color,opacity] duration-100 hover:bg-fill-1 active:bg-fill-2",
        "data-active:bg-fill-1 data-active:ring-2 data-active:ring-inset data-active:ring-selection",
        dimmed && "pointer-events-none opacity-50",
      )}
    >
      {saving ? <SavingMark px={28} /> : <PlayerPhoto photoKey={photoKey} px={28} fallback={<span aria-hidden className="size-7 shrink-0 rounded-full bg-fill-2" />} />}
      <span className="w-7 shrink-0 text-right text-sm text-muted-foreground nums">{player.number ? `#${player.number}` : ""}</span>
      <span className="min-w-0 flex-1 truncate text-sm text-foreground">{player.name}</span>
      <span className="shrink-0 truncate text-callout text-muted-foreground nums">{saving ? "Saving…" : meta}</span>
    </div>
  );
}

function NoMatch({ query, number }: { query: string; number: boolean }) {
  return (
    <div className="flex flex-col items-center gap-1 rounded-window px-4 py-8 text-center">
      <p className="text-sm font-medium text-foreground">No one matches “{query.trim()}”</p>
      <p className="text-callout text-muted-foreground">
        {number ? "Check the number, or search by your last name." : "Check the spelling, or search by your number."}
      </p>
    </div>
  );
}

/**
 * A coach's choice of whose plays, in a popover: the whole team first, then its players with their photos, searched
 * by name or number. The arrow keys move the ring and Return picks.
 */
export function PlayerChooser({ players, value, onChoose }: {
  players: GamePlayer[];
  /** Null: the whole team. */
  value: string | null;
  onChoose: (personKey: string | null) => void;
}) {
  const listId = useId();
  const [query, setQuery] = useState("");
  const q = playerQuery(query);
  const photos = usePlayerPhotos(useMemo(() => players.map((p) => p.personId), [players]));
  const shown = players.filter((p) => matchesQuery(p, q));
  const TEAM = "team";
  const keys = [...(q.searching ? [] : [TEAM]), ...shown.map((p) => p.personId)];
  const [activeKey, setActiveKey] = useState<string | null>(value ?? TEAM);
  const active = activeKey && keys.includes(activeKey) ? keys.indexOf(activeKey) : keys.length > 0 && q.searching ? 0 : -1;
  const optionId = (key: string) => `${listId}-${key}`;

  useEffect(() => {
    if (active >= 0) document.getElementById(optionId(keys[active]))?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- scroll when the ring moves
  }, [active]);

  const choose = (key: string) => onChoose(key === TEAM ? null : key);
  const option = (key: string) => {
    const i = keys.indexOf(key);
    return {
      id: optionId(key),
      role: "option" as const,
      "aria-selected": i === active,
      "data-active": i === active || undefined,
      onClick: () => choose(key),
      onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
      onPointerMove: () => activeKey !== key && setActiveKey(key),
    };
  };
  const chosen = (key: string) => (key === (value ?? TEAM) ? <Check className="size-4 shrink-0 text-foreground" aria-label="Chosen" /> : <span className="size-4 shrink-0" />);

  return (
    <div className="flex max-h-[min(26rem,var(--radix-popover-content-available-height))] flex-col">
      <div className="relative border-b border-separator p-2">
        <SearchField
          autoFocus
          inputClassName="pr-20"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveKey(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && active >= 0) {
              e.preventDefault();
              choose(keys[active]);
            } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              if (keys.length === 0) return;
              e.preventDefault();
              const next = active < 0 ? 0 : Math.min(keys.length - 1, Math.max(0, active + (e.key === "ArrowDown" ? 1 : -1)));
              setActiveKey(keys[next]);
            }
          }}
          placeholder="Name or number"
          aria-label="Name or number"
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? optionId(keys[active]) : undefined}
        />
        <MatchCount n={q.searching ? shown.length : 0} className="right-4" />
      </div>
      <div id={listId} role="listbox" aria-label="Plays of" className="min-h-0 flex-1 overflow-y-auto p-1">
        {!q.searching && (
          <div {...option(TEAM)} className={chooserRow}>
            <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-fill-2 text-muted-foreground">
              <Users className="size-3.5" />
            </span>
            <span className="min-w-0 flex-1 truncate">The whole team</span>
            {chosen(TEAM)}
          </div>
        )}
        {shown.length === 0 && <NoMatch query={query} number={q.number !== null} />}
        {shown.map((p) => (
          <div key={p.personId} {...option(p.personId)} className={chooserRow}>
            <PlayerPhoto photoKey={photos.get(p.personId)} px={28} fallback={<span aria-hidden className="size-7 shrink-0 rounded-full bg-fill-2" />} />
            <span className="w-6 shrink-0 text-right text-muted-foreground nums">{p.number ?? ""}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate">{p.name}</span>
              <span className="block truncate text-subheadline text-muted-foreground nums">{gamesAndPlays(p)}</span>
            </span>
            {chosen(p.personId)}
          </div>
        ))}
      </div>
    </div>
  );
}

const chooserRow = cn(
  "flex min-h-9 cursor-default items-center gap-2.5 rounded-md px-2 py-1 text-sm text-foreground outline-none",
  "transition-colors duration-100 active:bg-fill-3 data-active:bg-fill-2",
);

/** The finished video, playing, with a way to it on disk. */
export function MadeDialog({ path, vertical = true, onClose, onSend }: { path: string; vertical?: boolean; onClose: () => void; onSend: () => void }) {
  const name = path.split(/[/\\]/).pop() ?? path;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className={vertical ? "max-w-md" : "max-w-2xl"}>
        <DialogHeader>
          <DialogTitle>Your highlight is ready</DialogTitle>
          <DialogDescription className="truncate">{name}</DialogDescription>
        </DialogHeader>
        <div className={cn("mx-auto overflow-hidden rounded-xl bg-black", vertical ? "aspect-[9/16] h-[60vh] max-h-[560px]" : "aspect-video w-full")}>
          <video src={streamFileSrc(path)} className="size-full" controls autoPlay playsInline />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => revealItemInDir(path).catch(() => {})}>Show in folder</Button>
          <Button variant="outline" onClick={onSend}>
            <Smartphone />
            Send to phone
          </Button>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
