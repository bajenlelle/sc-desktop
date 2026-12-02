/**
 * The sequence lab: step 1 of the highlight editor, a measuring page behind the Highlights flag (2026-12-02).
 *
 * It builds a short sequence from the account's own games (two of them when there are two): whole clips, a clip
 * split in two, a slow section, a held frame, two cards and cuts between the games. It plays it on the sequence
 * player (lib/sequence-player.ts) in the real 9:16 stage, and counts what the editor's preview has to get right:
 * how long a cut takes to show its first frame, how far an out point is from the clip's end, how exact a hold is.
 * No framing is asked for (no Claude calls): every clip gets a made-up pan so the moving crop can be seen.
 *
 * Not a page for users. It goes when the editor's preview is built on what it measured.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import type { CropKeyframe } from "@scoutable/shared/lib/crop-path";
import { candidateWindow, myGames, playersInGames } from "@scoutable/shared/lib/highlight-games";
import { buildSequence, isSeamless, type SequenceItem } from "@scoutable/shared/lib/highlight-sequence";
import { getMyPlayer } from "@scoutable/shared/lib/my-player-db";
import { PreviewStage, type StageFormat } from "@/components/highlight/preview-stage";
import { Page } from "@/components/shell/page";
import { Toolbar } from "@/components/shell/toolbar";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/lib/auth-context";
import { useHotkeys, useKeyScope } from "@/lib/key-scope";
import { listEventsForMatches, listMatchesLight } from "@/lib/matches-db";
import type { Measure, SequencePlayer } from "@/lib/sequence-player";
import { createClient } from "@/lib/supabase/client";
import { useSequencePlayer } from "@/lib/use-sequence-player";
import { cn } from "@/lib/utils";
import { grabFrames } from "@/lib/video-frames";
import { probeMatches } from "@/lib/video-probe";

interface LabData {
  items: SequenceItem[];
  pans: Map<string, CropKeyframe[]>;
  who: string;
  games: string[];
}

type Load = { state: "loading" } | { state: "none"; why: string } | { state: "ready"; data: LabData };

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * A sequence handed in by the headless spec (headless/specs/Z-highlight-sequence.spec.ts), which plays the test
 * video: it has no game to read plays from. The spec reads the player's measures back through the same object.
 */
interface LabHook {
  items: SequenceItem[];
  pans?: Record<string, CropKeyframe[]>;
  stills?: boolean;
  player?: SequencePlayer;
}
const labHook = (): LabHook | undefined => (import.meta.env.MODE === "headless" ? (globalThis as { __sequenceLab?: LabHook }).__sequenceLab : undefined);

/** The lab's sequence from up to two games' suggested plays. */
function labItems(a: { file: string; windows: { start: number; end: number }[] }, b: { file: string; windows: { start: number; end: number }[] } | null): Pick<LabData, "items" | "pans"> {
  const fromA = (i: number) => ({ file: a.file, ...a.windows[i % a.windows.length] });
  const fromB = (i: number) => (b ? { file: b.file, ...b.windows[i % b.windows.length] } : fromA(i + 4));
  const items: SequenceItem[] = [];
  const pans = new Map<string, CropKeyframe[]>();
  const clip = (id: string, w: { file: string; start: number; end: number }, extra: Partial<Extract<SequenceItem, { kind: "clip" }>> = {}, range?: [number, number]) => {
    const [from, to] = range ?? [w.start, w.end];
    items.push({ kind: "clip", id, file: w.file, in: r3(from), out: r3(to), ...extra });
    // A made-up pan across the clip, the other way on every second one, to watch the crop move.
    const flip = pans.size % 2 === 1;
    pans.set(id, [
      { t: w.start, cx: flip ? 0.66 : 0.34 },
      { t: w.end, cx: flip ? 0.34 : 0.66 },
    ]);
  };
  const w1 = fromA(0);
  clip("whole", w1);
  const w2 = fromA(1);
  const mid = (w2.start + w2.end) / 2;
  clip("split-1", w2, {}, [w2.start, mid]);
  clip("split-2", w2, {}, [mid, w2.end]);
  pans.set("split-2", pans.get("split-1")!);
  const w3 = fromA(2);
  clip("slow", w3, { slows: [{ t: r3(w3.end - 2.5), length: 2, rate: 0.5 }] });
  items.push({ kind: "card", id: "card", seconds: 2 });
  clip("other-game-1", fromB(0));
  const w4 = fromA(3);
  clip("hold", w4, { drawings: [{ id: "hold-1", t: r3((w4.start + w4.end) / 2), hold: 1.5 }] });
  clip("other-game-2", fromB(1));
  items.push({ kind: "card", id: "end-card", seconds: 2 });
  return { items, pans };
}

async function loadLab(orgId: string): Promise<Load> {
  const list = (await listMatchesLight(orgId, { ownOnly: true })).filter((m) => !m.archivedAt && !m.isDemo && m.videoUrl && m.syncPoint);
  if (list.length === 0) return { state: "none", why: "No synced game with a video in this space." };
  const events = await listEventsForMatches(list.map((m) => m.id));
  const games = list.map((m) => ({ ...m, events: events[m.id] ?? [] }));
  const status = await probeMatches(games);
  const present = games.filter((g) => status.get(g.id) === "ok");
  if (present.length === 0) return { state: "none", why: "None of the games' video files could be opened." };

  // The account's own player when there is one, else whoever has the most plays to suggest.
  const me = await getMyPlayer(createClient()).catch(() => null);
  const people = playersInGames(present).slice(0, 40);
  const scored = people.map((p) => ({ p, mine: myGames(present, p.personId).filter((g) => g.candidates.length > 0) }));
  const pick = scored.find((s) => me && s.p.personId === me.personId && s.mine.length > 0) ?? scored.sort((x, y) => y.mine.reduce((n, g) => n + g.score, 0) - x.mine.reduce((n, g) => n + g.score, 0))[0];
  if (!pick || pick.mine.length === 0) return { state: "none", why: "No plays to suggest in these games." };

  const sources = pick.mine
    .sort((x, y) => y.score - x.score)
    .flatMap((g) => {
      const match = present.find((m) => m.id === g.id)!;
      const windows = g.candidates.flatMap((c) => candidateWindow(c, match.syncPoint) ?? []);
      return windows.length > 0 ? [{ file: match.videoUrl!, windows, title: `${g.homeTeam} – ${g.awayTeam}` }] : [];
    });
  if (sources.length === 0) return { state: "none", why: "The suggested plays couldn't be placed in the video." };
  const [a, b] = sources;
  return { state: "ready", data: { ...labItems(a, b ?? null), who: pick.p.name, games: [a.title, ...(b ? [b.title] : [])] } };
}

const stillKey = (file: string, at: number) => `${file}|${at.toFixed(3)}`;

/** A still of the first frame after every cut, so the stage has something to show while the video gets there. */
function useBridgeStills(sequence: ReturnType<typeof buildSequence>, enabled: boolean): Map<string, string> {
  const [stills, setStills] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const wanted = sequence.spans.flatMap((s, i) => {
      const before = sequence.spans[i - 1];
      return s.kind === "play" && before?.kind !== "hold" && !isSeamless(before, s) ? [{ file: s.file, at: s.srcFrom }] : [];
    });
    (async () => {
      for (const w of wanted) {
        try {
          const [frame] = await grabFrames(w.file, { kind: "times", times: [w.at] }, { kind: "jpeg", width: 960, quality: 4 });
          if (cancelled) return;
          if (frame) setStills((m) => new Map(m).set(stillKey(w.file, w.at), `data:image/jpeg;base64,${frame.dataBase64}`));
        } catch {
          // No still: the stage shows the video as it is during that cut.
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sequence, enabled]);
  return stills;
}

const median = (xs: number[]) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((p, q) => p - q);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

interface Row {
  label: string;
  n: number;
  value: string;
}

function summarise(measures: Measure[]): Row[] {
  const rows: Row[] = [];
  const cuts = measures.filter((m): m is Extract<Measure, { kind: "cut" }> => m.kind === "cut");
  const names: Record<string, string> = {
    "same-file": "Cut, same game",
    "other-file": "Cut, other game",
    "in-place": "Start in place (after a hold, a card, a pause)",
    prepared: "Cut to the second video",
    seamless: "Split seam (no seek)",
  };
  for (const how of ["same-file", "other-file", "in-place", "prepared", "seamless"] as const) {
    const group = cuts.filter((c) => c.how === how);
    if (group.length === 0) continue;
    if (how === "seamless") {
      rows.push({ label: names[how], n: group.length, value: "played through" });
      continue;
    }
    const ms = group.map((c) => c.ms);
    const off = group.flatMap((c) => (c.firstFrameOffsetMs === null ? [] : [c.firstFrameOffsetMs]));
    rows.push({ label: names[how], n: group.length, value: `${Math.round(median(ms)!)} ms to first frame (max ${Math.max(...ms)}), first frame ${Math.round(median(off) ?? 0)} ms in` });
  }
  const outs = measures.filter((m): m is Extract<Measure, { kind: "out" }> => m.kind === "out");
  const frames = outs.flatMap((o) => (o.lastFrameVsEndFrames === null ? [] : [o.lastFrameVsEndFrames]));
  if (outs.length > 0) {
    rows.push({
      label: "Out point: last frame against the end",
      n: outs.length,
      value: frames.length > 0 ? `${median(frames)} frames (from ${Math.min(...frames)} to ${Math.max(...frames)}), ${outs.filter((o) => o.by === "clock").length} by the clock` : "no frames reported",
    });
  }
  const holds = measures.filter((m): m is Extract<Measure, { kind: "hold" }> => m.kind === "hold");
  if (holds.length > 0) rows.push({ label: "Held frame: off by", n: holds.length, value: `${Math.round(median(holds.map((h) => h.actualMs - h.wantedMs))!)} ms` });
  const runs = measures.filter((m): m is Extract<Measure, { kind: "run" }> => m.kind === "run");
  if (runs.length > 0) {
    const last = runs[runs.length - 1];
    rows.push({ label: "Whole run: longer than the sequence by", n: runs.length, value: `${last.actualMs - last.wantedMs} ms of ${last.wantedMs}` });
  }
  return rows;
}

const clockText = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;

export function HighlightSequenceLabPage() {
  const { activeOrgId } = useAuth();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [format, setFormat] = useState<StageFormat>("9:16");
  const [elements, setElements] = useState<1 | 2>(1);
  const [useStills, setUseStills] = useState(() => labHook()?.stills ?? true);
  const [loop, setLoop] = useState(false);
  const [measures, setMeasures] = useState<Measure[]>([]);

  useEffect(() => {
    const handed = labHook();
    if (handed) {
      setLoad({ state: "ready", data: { items: handed.items, pans: new Map(Object.entries(handed.pans ?? {})), who: "Test video", games: [] } });
      return;
    }
    if (!activeOrgId) return;
    let cancelled = false;
    setLoad({ state: "loading" });
    loadLab(activeOrgId)
      .then((next) => !cancelled && setLoad(next))
      .catch((e) => !cancelled && setLoad({ state: "none", why: e instanceof Error ? e.message : String(e) }));
    return () => {
      cancelled = true;
    };
  }, [activeOrgId]);

  const data = load.state === "ready" ? load.data : null;
  const sequence = useMemo(() => buildSequence(data?.items ?? []), [data]);
  const { player, videos, snapshot } = useSequencePlayer(sequence, elements);
  const stills = useBridgeStills(sequence, useStills);
  useEffect(() => {
    const handed = labHook();
    if (handed) handed.player = player;
  }, [player]);
  const keyframesOf = useCallback((id: string) => data?.pans.get(id), [data]);
  const bridgeStill = useStills && snapshot.bridge ? (stills.get(stillKey(snapshot.bridge.file, snapshot.bridge.at)) ?? null) : null;

  // The scrubber and the clock follow the player every display frame, outside React.
  const rangeRef = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const t = player.time();
      if (rangeRef.current && document.activeElement !== rangeRef.current) rangeRef.current.value = String(t);
      const text = `${clockText(t)} / ${clockText(player.duration())}`;
      if (timeRef.current && timeRef.current.textContent !== text) timeRef.current.textContent = text;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [player]);

  useEffect(() => {
    const id = window.setInterval(() => setMeasures((m) => (m.length === player.measures.length ? m : [...player.measures])), 400);
    return () => window.clearInterval(id);
  }, [player]);

  // Loop: a run that reached the end starts again.
  useEffect(() => {
    if (loop && !snapshot.playing && sequence.duration > 0 && player.time() >= sequence.duration - 0.01) player.play();
  }, [loop, snapshot.playing, player, sequence]);

  useKeyScope("highlight-lab");
  useHotkeys("highlight-lab", (e) => {
    if (e.key === " ") {
      e.preventDefault();
      player.toggle();
    }
  });

  const rows = useMemo(() => summarise(measures), [measures]);
  const copy = () => {
    const framesReported = typeof videos[0]?.requestVideoFrameCallback === "function";
    const text = JSON.stringify({ format, elements, stills: useStills, framesReported, agent: navigator.userAgent, summary: rows, measures }, null, 2);
    void navigator.clipboard.writeText(text);
  };

  return (
    <Page>
      <Toolbar variant="static" back={{ path: "/highlights", label: "Highlights" }} title="Sequence lab" subtitle={data ? [data.who, ...data.games].join(" · ") : "Measuring the highlight preview"} />
      {load.state !== "ready" ? (
        <p className="px-6 py-8 text-sm text-muted-foreground" aria-busy={load.state === "loading"}>
          {load.state === "loading" ? "Loading your games…" : load.why}
        </p>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_24rem] gap-4 p-4">
          <div className="flex min-h-0 flex-col gap-3">
            <PreviewStage player={player} videos={videos} snapshot={snapshot} format={format} keyframesOf={keyframesOf} bridgeStill={bridgeStill} className="flex-1">
              {snapshot.spanKind === "card" && <div className="flex h-full items-center justify-center bg-neutral-900 text-sm text-white/70">Card</div>}
              {format === "9:16" && snapshot.spanKind !== "card" && (
                <>
                  <div className="pointer-events-none absolute inset-x-0 top-[14%] border-t border-dashed border-white/35" />
                  <div className="pointer-events-none absolute inset-x-0 bottom-[35%] border-t border-dashed border-white/35" />
                </>
              )}
              <span className="nums absolute left-2 top-2 rounded bg-black/55 px-1.5 py-0.5 text-[11px] text-white" data-lab-mode={snapshot.mode}>
                {snapshot.mode}
                {snapshot.itemId ? ` · ${snapshot.itemId}` : ""}
                {elements === 2 ? ` · video ${snapshot.active + 1}` : ""}
              </span>
            </PreviewStage>
            <div className="flex items-center gap-3">
              <Button size="icon-sm" variant="ghost" aria-label={snapshot.playing ? "Pause" : "Play"} onClick={() => player.toggle()}>
                {snapshot.playing ? <Pause /> : <Play />}
              </Button>
              <Button size="icon-sm" variant="ghost" aria-label="Play from the start" onClick={() => { player.seek(0); player.play(); }}>
                <RotateCcw />
              </Button>
              <input
                ref={rangeRef}
                type="range"
                min={0}
                max={sequence.duration}
                step={0.01}
                defaultValue={0}
                aria-label="Position"
                className="min-w-0 flex-1"
                onInput={(e) => player.seek(Number(e.currentTarget.value))}
                onPointerUp={(e) => e.currentTarget.blur()}
              />
              <span ref={timeRef} className="nums w-28 text-right text-xs text-muted-foreground" />
            </div>
          </div>

          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto text-sm">
            <div className="flex flex-col gap-2.5">
              <label className="flex items-center justify-between gap-3">
                Shape
                <SegmentedControl aria-label="Shape" value={format} onValueChange={setFormat} options={[{ value: "9:16", label: "9:16" }, { value: "16:9", label: "16:9" }]} />
              </label>
              <label className="flex items-center justify-between gap-3">
                Video elements
                <SegmentedControl aria-label="Video elements" value={String(elements) as "1" | "2"} onValueChange={(v) => setElements(v === "2" ? 2 : 1)} options={[{ value: "1", label: "One" }, { value: "2", label: "Two" }]} />
              </label>
              <label className="flex items-center justify-between gap-3">
                Still over each cut
                <Switch checked={useStills} onCheckedChange={setUseStills} />
              </label>
              <label className="flex items-center justify-between gap-3">
                Play again at the end
                <Switch checked={loop} onCheckedChange={setLoop} />
              </label>
            </div>

            <div>
              <p className="mb-1.5 text-xs font-medium text-muted-foreground">Sequence</p>
              <ol className="flex flex-col gap-0.5">
                {sequence.spans.map((s, i) => (
                  <li key={i} className={cn("nums flex justify-between gap-2 rounded px-1.5 py-0.5 text-xs", i === snapshot.index ? "bg-fill-2" : "text-muted-foreground")}>
                    <span className="truncate">
                      {s.kind === "play" ? `${s.itemId}${s.rate !== 1 ? ` ×${s.rate}` : ""}` : s.kind === "hold" ? `${s.itemId} (held)` : s.itemId}
                    </span>
                    <span>{clockText(s.seqStart)}</span>
                  </li>
                ))}
              </ol>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <p className="text-xs font-medium text-muted-foreground">Measured</p>
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => { player.measures = []; setMeasures([]); }}>Clear</Button>
                  <Button size="sm" variant="outline" onClick={copy}>Copy results</Button>
                </div>
              </div>
              {rows.length === 0 ? (
                <p className="text-xs text-muted-foreground">Play the sequence to the end.</p>
              ) : (
                <dl className="flex flex-col gap-2" data-lab-results>
                  {rows.map((r) => (
                    <div key={r.label}>
                      <dt className="text-xs text-muted-foreground">{r.label} · {r.n}</dt>
                      <dd className="nums text-xs">{r.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          </div>
        </div>
      )}
    </Page>
  );
}
