/**
 * Pieces the Highlights pages share: what a play is called on a tile, "Who are you?", and the finished video.
 */
import { useMemo, useState } from "react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { Smartphone } from "lucide-react";
import type { GamePlayer } from "@scoutable/shared/lib/highlight-games";
import type { HighlightCandidate } from "@scoutable/shared/lib/highlight-picks";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { GroupedList, GroupHeader, GroupRow } from "@/components/ui/group";
import { SearchField } from "@/components/ui/search-field";
import { streamFileSrc } from "@/lib/stream";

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

/** Who the account is: picked once, from everyone in the space's games. */
export function PlayerPicker({ players, onPick, onCancel }: {
  players: GamePlayer[];
  onPick: (p: GamePlayer) => Promise<void>;
  onCancel?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState<string | null>(null);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? players.filter((p) => p.name.toLowerCase().includes(q) || p.number === q.replace("#", "")) : players;
    const byTeam = new Map<string, GamePlayer[]>();
    for (const p of list) byTeam.set(p.teamName, [...(byTeam.get(p.teamName) ?? []), p]);
    return [...byTeam.entries()];
  }, [players, query]);
  return (
    <div className="mx-auto flex max-w-lg flex-col gap-4">
      <div className="px-1">
        <h2 className="text-title-3">Who are you?</h2>
        <p className="mt-1 text-sm text-muted-foreground">Pick yourself once. Your plays are found by this in every game you import.</p>
      </div>
      <SearchField value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name or number" aria-label="Search players" />
      {shown.map(([team, list]) => (
        <section key={team}>
          <GroupHeader title={team} />
          <GroupedList>
            {list.map((p) => (
              <GroupRow
                key={p.personId}
                onClick={saving ? undefined : async () => {
                  setSaving(p.personId);
                  try { await onPick(p); } finally { setSaving(null); }
                }}
                leading={<span className="w-8 text-right text-muted-foreground nums">{p.number ? `#${p.number}` : ""}</span>}
                label={p.name}
                trailing={saving === p.personId ? <span className="text-xs text-muted-foreground">Saving…</span> : undefined}
                chevron
              />
            ))}
          </GroupedList>
        </section>
      ))}
      {onCancel && <Button variant="ghost" className="self-start" onClick={onCancel}>Cancel</Button>}
    </div>
  );
}

/** The finished video, playing, with a way to it on disk. */
export function MadeDialog({ path, onClose, onSend }: { path: string; onClose: () => void; onSend: () => void }) {
  const name = path.split(/[/\\]/).pop() ?? path;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Your highlight is ready</DialogTitle>
          <DialogDescription className="truncate">{name}</DialogDescription>
        </DialogHeader>
        <div className="mx-auto aspect-[9/16] h-[60vh] max-h-[560px] overflow-hidden rounded-xl bg-black">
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
