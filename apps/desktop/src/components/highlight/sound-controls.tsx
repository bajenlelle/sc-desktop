/**
 * The inspector's sound: a clip's own level or none, and for the whole video the game's level and a song of the
 * user's own under it (where in the song it starts, how loud, fading in and out, and the game's sound lowered
 * under it). A level slider moves the preview as it's dragged and is one step of the history when let go.
 */
import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Music, X } from "lucide-react";
import type { HighlightClipItem, HighlightMusic } from "@scoutable/shared/lib/highlight-project";
import { Section } from "@/components/highlight/clip-effects";
import { ItemHeader } from "@/components/highlight/clip-inspector";
import { Button } from "@/components/ui/button";
import { Stepper } from "@/components/ui/stepper";
import { Switch } from "@/components/ui/switch";
import { streamFileSrc } from "@/lib/stream";
import { ALT_KEY_NAME } from "@/lib/platform";

/** A 0..1 level as a slider that saves when it's let go. */
export function LevelSlider({ label, value, onCommit, disabled }: { label: string; value: number; onCommit: (value: number) => void; disabled?: boolean }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (Math.abs(draft - value) > 0.001) onCommit(draft);
  };
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="w-14 shrink-0 text-muted-foreground">{label}</span>
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={Math.round(draft * 100)}
        disabled={disabled}
        aria-label={label}
        className="min-w-0 flex-1 accent-foreground disabled:opacity-40"
        onChange={(e) => setDraft(Number(e.target.value) / 100)}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      <span className="w-9 shrink-0 text-right text-xs text-muted-foreground nums">{Math.round(draft * 100)}%</span>
    </label>
  );
}

export function ClipSoundSection({ clip, onSound }: { clip: HighlightClipItem; onSound: (sound: { volume?: number; muted?: boolean }) => void }) {
  return (
    <Section title="Sound">
      <label className="flex items-center justify-between gap-2 text-sm">
        Game sound on this clip
        <Switch checked={!clip.muted} onCheckedChange={(on) => onSound({ muted: !on })} aria-label="Game sound on this clip" />
      </label>
      <LevelSlider label="Level" value={clip.volume ?? 1} disabled={clip.muted} onCommit={(volume) => onSound({ volume })} />
    </Section>
  );
}

const seconds = (s: number) => `${Math.round(s * 10) / 10} s`;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** How long a sound file plays, read from its own metadata; 0 when it can't be read. */
function soundDuration(path: string): Promise<number> {
  return new Promise((resolve) => {
    const a = new Audio();
    const done = (ms: number) => {
      a.removeAttribute("src");
      a.load();
      resolve(ms);
    };
    a.preload = "metadata";
    a.onloadedmetadata = () => done(Number.isFinite(a.duration) ? Math.round(a.duration * 1000) : 0);
    a.onerror = () => done(0);
    window.setTimeout(() => done(0), 5000);
    a.src = streamFileSrc(path);
  });
}

export function VideoSoundSection({
  gameVolume,
  music,
  onGameVolume,
  onMusic,
}: {
  gameVolume: number;
  music: HighlightMusic | null;
  onGameVolume: (volume: number) => void;
  onMusic: (music: HighlightMusic | null, label: string) => void;
}) {
  const pick = async () => {
    const path = await open({ multiple: false, directory: false, filters: [{ name: "Music", extensions: ["mp3", "m4a", "aac", "wav"] }] });
    if (typeof path !== "string") return;
    const durationMs = await soundDuration(path);
    const name = path.split(/[/\\]/).pop() ?? path;
    onMusic({ path, name, durationMs, offset: 0, volume: 0.8, fadeIn: 0.5, fadeOut: 1.5, duckGame: true }, "Add music");
  };
  return (
    <Section title="Sound">
      <LevelSlider label="Game" value={gameVolume} onCommit={onGameVolume} />
      {music ? (
        <div className="rounded-md bg-fill-1 p-2">
          <MusicControls music={music} onMusic={onMusic} />
        </div>
      ) : (
        <Button variant="outline" size="xs" className="self-start" onClick={() => void pick()}>
          <Music />
          Add music…
        </Button>
      )}
      <p className="text-xs text-muted-foreground">Instagram and TikTok may mute a video with music you don't have the rights to. Their own sounds are cleared to use.</p>
    </Section>
  );
}

/** The song's own settings: its level, where in it the video's stretch starts, its fades, the game lowered under it. */
export function MusicControls({ music, onMusic }: { music: HighlightMusic; onMusic: (music: HighlightMusic | null, label: string) => void }) {
  return (
    <div className="flex flex-col gap-2" aria-label="Music">
      <div className="flex items-center gap-1.5 text-sm">
        <Music className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate" title={music.name}>{music.name}</span>
        <Button variant="ghost" size="icon-xs" aria-label="Remove music" onClick={() => onMusic(null, "Remove music")}><X /></Button>
      </div>
      <LevelSlider label="Music" value={music.volume} onCommit={(volume) => onMusic({ ...music, volume }, "Music level")} />
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="text-muted-foreground">Start the song at</span>
        <Stepper
          label="song start"
          value={music.offset}
          step={1}
          min={0}
          max={music.durationMs > 0 ? Math.max(0, music.durationMs / 1000 - 1) : 600}
          format={clock}
          onChange={(offset) => onMusic({ ...music, offset }, "Song start")}
        />
      </div>
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="text-muted-foreground">Fade in</span>
        <Stepper label="fade in" value={music.fadeIn} step={0.5} min={0} max={5} format={seconds} onChange={(fadeIn) => onMusic({ ...music, fadeIn }, "Fade in")} />
      </div>
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="text-muted-foreground">Fade out</span>
        <Stepper label="fade out" value={music.fadeOut} step={0.5} min={0} max={5} format={seconds} onChange={(fadeOut) => onMusic({ ...music, fadeOut }, "Fade out")} />
      </div>
      <label className="flex items-center justify-between gap-2 text-sm">
        Lower the game sound
        <Switch checked={music.duckGame} onCheckedChange={(duckGame) => onMusic({ ...music, duckGame }, duckGame ? "Lower the game sound" : "Full game sound")} aria-label="Lower the game sound" />
      </label>
    </div>
  );
}

/** The song selected on the timeline: its settings, under a way back to the whole video's. */
export function MusicInspector({ music, onMusic, onBack }: { music: HighlightMusic; onMusic: (music: HighlightMusic | null, label: string) => void; onBack: () => void }) {
  return (
    <div className="flex flex-col" aria-label="Song">
      <ItemHeader title="Music" subtitle="Your song under the video" onBack={onBack} />
      <Section title="Song">
        <MusicControls music={music} onMusic={onMusic} />
        <p className="text-xs text-muted-foreground">On the timeline: drag the song to move it, drag an end to cut it, and {ALT_KEY_NAME}-drag to pick the part that plays.</p>
      </Section>
    </div>
  );
}
