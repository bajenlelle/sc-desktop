/**
 * The inspector beside the preview: what can be changed on the selected clip (its ends, its framing, a copy,
 * taking it out), on the selected card (its words, how long it shows), or, with nothing selected, on the whole video
 * (its shape, its length against the kind's aim, cards to add).
 */
import type { ReactNode } from "react";
import { AlertTriangle, Award, ChevronLeft, Copy, IdCard, Maximize2, Minus, Plus, RotateCcw, Trash2, Trophy, Type } from "lucide-react";
import {
  CARD_MAX_SECONDS,
  CARD_MIN_SECONDS,
  type HighlightCard,
  type HighlightCardItem,
  type HighlightClipItem,
  type HighlightFormat,
  type HighlightProjectDoc,
} from "@scoutable/shared/lib/highlight-project";
import { CommitInput } from "@/components/highlight/clip-effects";
import { formatLength } from "@/components/highlight/highlight-parts";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Switch } from "@/components/ui/switch";
import { labelRules } from "@scoutable/shared/lib/highlight-export-plan";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Stepper } from "@/components/ui/stepper";
import { modKey } from "@/lib/platform";

const NUDGE = 0.5;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-t border-separator px-3 py-3 first:border-t-0">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

/** The selected item's title, under a way back: to the whole video's settings, or to the clip an effect is on. */
export function ItemHeader({ title, subtitle, onBack, backLabel = "Video", trailing }: {
  title: ReactNode;
  subtitle: ReactNode;
  onBack?: () => void;
  backLabel?: string;
  /** Beside the title: the clip's length and its fine trim. */
  trailing?: ReactNode;
}) {
  return (
    <div className="px-3 pt-2 pb-2">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="-ml-1 mb-1 flex h-6 max-w-full items-center gap-0.5 rounded-md px-1 text-xs font-medium text-muted-foreground outline-none transition-colors duration-100 hover:bg-fill-1 hover:text-foreground focus-visible:ring-2 focus-visible:ring-selection"
          title={backLabel === "Video" ? "Back to the video's settings (Esc)" : `Back to ${backLabel} (Esc)`}
        >
          <ChevronLeft className="size-3.5 shrink-0" />
          <span className="truncate">{backLabel}</span>
        </button>
      )}
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{title}</div>
          {subtitle && <p className="truncate text-xs text-muted-foreground nums">{subtitle}</p>}
        </div>
        {trailing}
      </div>
    </div>
  );
}

/**
 * Fine trim for one end, beside the clip's length: + always makes the clip longer (the start earlier, the end
 * later), − shorter. Dragging the ends on the timeline is the main way; this is for half a second at a time.
 */
function TrimEnd({ edge, onLonger, onShorter }: { edge: "Start" | "End"; onLonger: () => void; onShorter: () => void }) {
  const [longer, shorter] = edge === "Start" ? ["Start earlier", "Start later"] : ["End later", "End earlier"];
  return (
    <span className="flex items-center gap-0.5 text-xs text-muted-foreground">
      <span className="mr-0.5">{edge}</span>
      <Button variant="ghost" size="icon-xs" aria-label={shorter} title={`${shorter}: half a second shorter`} onClick={onShorter}><Minus /></Button>
      <Button variant="ghost" size="icon-xs" aria-label={longer} title={`${longer}: half a second longer`} onClick={onLonger}><Plus /></Button>
    </span>
  );
}

/** What the clip's framing is, in words. */
function framingText(clip: HighlightClipItem, framing: boolean, own: boolean): string {
  const who = own ? "you" : "the player";
  if (framing) return `Following ${who}…`;
  switch (clip.crop.mode) {
    case "auto":
      return clip.crop.check ? `Follows ${who}. Check it` : `Follows ${who}`;
    case "manual":
      return "Set by you";
    case "pending":
      return `Waiting to follow ${who}`;
    case "centre":
      return clip.crop.reason === "failed" ? `Centred. Couldn't follow ${who}` : "Centred";
  }
}

export function ClipInspector({
  clip,
  title,
  subtitle,
  framing,
  canFrame,
  vertical,
  onTrim,
  onFullFrame,
  onCentre,
  onFrameAgain,
  onDuplicate,
  onRemove,
  onBack,
  own = true,
  children,
}: {
  clip: HighlightClipItem;
  /** The video is of the account's own plays: the framing says "you". */
  own?: boolean;
  title: string;
  subtitle: string | null;
  /** Its framing is running now. */
  framing: boolean;
  /** It's a suggestion and framing is on: it can be framed again. */
  canFrame: boolean;
  vertical: boolean;
  onTrim: (ends: { in?: number; out?: number }) => void;
  onFullFrame: () => void;
  onCentre: () => void;
  onFrameAgain: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
  /** Back to the whole video's settings. */
  onBack?: () => void;
  /** Effects and text, between framing and the clip's own actions. */
  children?: ReactNode;
}) {
  const auto = clip.crop.mode === "auto" ? clip.crop : null;
  return (
    <div className="flex flex-col" aria-label="Clip">
      <ItemHeader title={title} subtitle={subtitle} onBack={onBack} trailing={<span className="pt-px text-sm font-medium nums">{formatLength(clip.out - clip.in)}</span>} />
      <div className="-mt-1 flex items-center justify-between gap-2 px-3 pb-2.5" aria-label="Length">
        <TrimEnd edge="Start" onLonger={() => onTrim({ in: clip.in - NUDGE })} onShorter={() => onTrim({ in: clip.in + NUDGE })} />
        <TrimEnd edge="End" onLonger={() => onTrim({ out: clip.out + NUDGE })} onShorter={() => onTrim({ out: clip.out - NUDGE })} />
      </div>
      {vertical && (
        <Section title="Framing">
          <p className="text-sm">{framingText(clip, framing, own)}</p>
          {auto?.shotMissing && (
            <p className="flex items-start gap-1 text-xs font-medium text-warning">
              <AlertTriangle className="mt-px size-3 shrink-0" />
              The shot may be outside this clip. Check the game's sync.
            </p>
          )}
          <p className="text-xs text-muted-foreground">Drag the picture to move the window at that moment, or edit the framing over the whole picture.</p>
          <div className="flex flex-wrap gap-1.5">
            <Button variant="outline" size="xs" onClick={onFullFrame}><Maximize2 />Edit framing</Button>
            {clip.crop.mode !== "centre" && clip.crop.mode !== "pending" && <Button variant="outline" size="xs" onClick={onCentre}>Centre</Button>}
            {canFrame && !framing && clip.crop.mode !== "auto" && clip.crop.mode !== "pending" && (
              <Button variant="outline" size="xs" onClick={onFrameAgain}><RotateCcw />Follow me</Button>
            )}
          </div>
        </Section>
      )}
      {children}
      <Section title="Clip">
        <div className="flex flex-wrap gap-1.5">
          <Button variant="outline" size="xs" onClick={onDuplicate}><Copy />Duplicate <Kbd>{modKey("D")}</Kbd></Button>
          <Button variant="outline" size="xs" onClick={onRemove} className="text-destructive hover:text-destructive"><Trash2 />Remove</Button>
        </div>
      </Section>
    </div>
  );
}

type IntroFields = Extract<HighlightCard, { type: "intro" }>["fields"];
const INTRO_FIELDS: { key: Exclude<keyof IntroFields, "photoKey">; label: string; placeholder: string }[] = [
  { key: "name", label: "Name", placeholder: "Your name" },
  { key: "number", label: "Number", placeholder: "7" },
  { key: "position", label: "Position", placeholder: "Guard" },
  { key: "height", label: "Height", placeholder: "185 cm" },
  { key: "year", label: "Class of", placeholder: "2028" },
  { key: "team", label: "Team", placeholder: "Your team" },
  { key: "contact", label: "Contact", placeholder: "Email or phone" },
];
const seconds1 = (s: number) => `${(Math.round(s * 10) / 10).toFixed(1)} s`;

const CARD_TITLES: Partial<Record<HighlightCard["type"], [string, string]>> = {
  intro: ["Intro card", "Who you are, before the first clip"],
  text: ["Text card", "A full frame of your own words"],
  potg: ["Player of the game", "Their name, their line and the result"],
  result: ["Result card", "The teams and the final score"],
};

export function CardInspector({ item, onCard, onSeconds, onDuplicate, onRemove, onBack }: {
  item: HighlightCardItem;
  onCard: (card: HighlightCard) => void;
  onSeconds: (seconds: number) => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onBack?: () => void;
}) {
  const card = item.card;
  return (
    <div className="flex flex-col" aria-label="Card">
      <ItemHeader title={CARD_TITLES[card.type]?.[0] ?? "Card"} subtitle={CARD_TITLES[card.type]?.[1] ?? null} onBack={onBack} />
      {card.type === "intro" && (
        <Section title="On the card">
          {INTRO_FIELDS.map((f) => (
            <label key={f.key} className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-2 text-sm">
              <span className="text-muted-foreground">{f.label}</span>
              <CommitInput
                label={f.label}
                value={card.fields[f.key] ?? ""}
                placeholder={f.placeholder}
                onCommit={(v) => onCard({ type: "intro", fields: { ...card.fields, [f.key]: v.trim() || undefined, name: f.key === "name" ? v.trim() : card.fields.name } })}
              />
            </label>
          ))}
          <p className="text-xs text-muted-foreground">Coaches look for name, number, position, height, class and how to reach you.</p>
        </Section>
      )}
      {card.type === "potg" && (
        <Section title="On the card">
          {([
            ["name", "Name", "#7 Your name"],
            ["line", "Line", "22 pts · 6 reb"],
            ["result", "Result", "Home 70–60 Away"],
          ] as const).map(([key, label, placeholder]) => (
            <label key={key} className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-2 text-sm">
              <span className="text-muted-foreground">{label}</span>
              <CommitInput label={label} value={card[key]} placeholder={placeholder} onCommit={(v) => onCard({ ...card, [key]: v.trim() })} />
            </label>
          ))}
        </Section>
      )}
      {card.type === "result" && (
        <Section title="On the card">
          {([
            ["home", "Home", "Home team"],
            ["score", "Score", "70–60"],
            ["away", "Away", "Away team"],
          ] as const).map(([key, label, placeholder]) => (
            <label key={key} className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-2 text-sm">
              <span className="text-muted-foreground">{label}</span>
              <CommitInput label={label} value={card[key]} placeholder={placeholder} onCommit={(v) => onCard({ ...card, [key]: v.trim() })} />
            </label>
          ))}
        </Section>
      )}
      {card.type === "text" && (
        <Section title="Text">
          <CommitInput label="Card text" value={card.text} placeholder="Defense" maxLength={80} onCommit={(v) => onCard({ type: "text", text: v })} />
        </Section>
      )}
      <Section title="Length">
        <div className="flex items-center justify-between gap-2 text-sm">
          <span>Shows for</span>
          <Stepper label="card length" value={item.seconds} step={0.5} min={CARD_MIN_SECONDS} max={CARD_MAX_SECONDS} format={seconds1} onChange={onSeconds} />
        </div>
      </Section>
      <Section title="Card">
        <div className="flex flex-wrap gap-1.5">
          <Button variant="outline" size="xs" onClick={onDuplicate}><Copy />Duplicate <Kbd>{modKey("D")}</Kbd></Button>
          <Button variant="outline" size="xs" onClick={onRemove} className="text-destructive hover:text-destructive"><Trash2 />Remove</Button>
        </div>
      </Section>
    </div>
  );
}

const FORMATS: { value: HighlightFormat; label: string }[] = [
  { value: "9:16", label: "Vertical 9:16" },
  { value: "16:9", label: "Wide 16:9" },
];

export function VideoInspector({ doc, seconds, clips, onFill, canFill, onFormat, onAddIntro, onAddPotg, onAddResult, onAddText, onLabels, onFollowAll, children }: {
  doc: HighlightProjectDoc;
  seconds: number;
  clips: number;
  onFill: () => void;
  /** There are suggestions left to add. */
  canFill: boolean;
  onFormat: (format: HighlightFormat) => void;
  /** Null when the video has an intro card already, or its subject is a team. */
  onAddIntro: (() => void) | null;
  /** Null when the video has one already, or its subject is a team. */
  onAddPotg: (() => void) | null;
  /** Null when the video has one already. */
  onAddResult: (() => void) | null;
  onAddText: () => void;
  /** Labels on every play, or none. */
  onLabels: (on: boolean) => void;
  /** A playlist's video in 9:16: every clip's window follows its player (one framing each, asked for). */
  onFollowAll?: (() => void) | null;
  /** Sound and music, before the tips. */
  children?: ReactNode;
}) {
  const short = seconds < doc.targetSeconds - 2;
  return (
    <div className="flex flex-col" aria-label="Video">
      <div className="px-3 pt-3 pb-2">
        <p className="text-sm font-medium">Your video</p>
        <p className="text-xs text-muted-foreground nums">{clips === 1 ? "1 clip" : `${clips} clips`} · {doc.format}</p>
      </div>
      <Section title="Shape">
        <SegmentedControl aria-label="Shape" value={doc.format} onValueChange={(v) => onFormat(v as HighlightFormat)} options={FORMATS} />
        <p className="text-xs text-muted-foreground">
          {doc.format === "9:16" ? (doc.subject.kind === "player" ? "For Reels, TikTok and Shorts. The picture follows you." : "For Reels, TikTok and Shorts.") : "The whole court, for coaches and recruiting."}
        </p>
        {onFollowAll && (
          <Button variant="outline" size="xs" className="self-start" onClick={onFollowAll}>
            Follow the players
          </Button>
        )}
      </Section>
      <Section title="Length">
        {doc.targetSeconds > 0 ? (
          <>
            <p className="text-sm nums">{formatLength(seconds)} <span className="text-muted-foreground">of about {formatLength(doc.targetSeconds)}</span></p>
            <div className="h-1 overflow-hidden rounded-full bg-fill-3">
              <div className="h-full origin-left bg-primary" style={{ transform: `scaleX(${Math.min(1, seconds / Math.max(1, doc.targetSeconds))})` }} />
            </div>
          </>
        ) : (
          <p className="text-sm nums">{formatLength(seconds)}</p>
        )}
        {short && canFill && (
          <Button variant="outline" size="xs" className="self-start" onClick={onFill}>
            <Plus />Add your next best plays
          </Button>
        )}
      </Section>
      <Section title="Text on plays">
        <label className="flex items-center justify-between gap-2 text-sm">
          <span>Label every play</span>
          <Switch checked={labelRules(doc).labels} onCheckedChange={onLabels} aria-label="Label every play" />
        </label>
        <p className="text-xs text-muted-foreground">A short line on each play, like “3PT made · Q2 4:10”. Change one clip in its own settings.</p>
      </Section>
      <Section title="Cards">
        <div className="flex flex-wrap gap-1.5">
          {onAddIntro && <Button variant="outline" size="xs" onClick={onAddIntro}><IdCard />Intro card</Button>}
          {onAddPotg && <Button variant="outline" size="xs" onClick={onAddPotg}><Award />Player of the game</Button>}
          {onAddResult && <Button variant="outline" size="xs" onClick={onAddResult}><Trophy />Result</Button>}
          <Button variant="outline" size="xs" onClick={onAddText}><Type />Text card</Button>
        </div>
        <p className="text-xs text-muted-foreground">A text card goes in after the clip at the playhead.</p>
      </Section>
      {children}
      <Section title="Tips">
        <p className="text-xs text-muted-foreground">Select a clip to change it, and click an empty part of the timeline to come back here. <Kbd>Space</Kbd> plays, <Kbd>{modKey("Z")}</Kbd> undoes.</p>
      </Section>
    </div>
  );
}
