/**
 * The draw mode's bar under the player, in place of the clip's own row.
 * First row: the tools, undo, Remove drawing and Done. Second: the chosen
 * tool's kinds (arrows in basketball diagram notation) and colours, and the
 * drawing's own time. Third: the spotlight's player, if it is to have one,
 * and what to do. Selecting a shape chooses its tool (use-draw-session),
 * so the bar is always about one thing.
 */
import { useState } from "react";
import { BrickWall, ChevronDown, Eye, Flashlight, MoveUpRight, Redo2, Trash2, Type, Undo2, Waypoints } from "lucide-react";
import {
  DRAWING_COLORS,
  drawingStep,
  drawingTurnCount,
  HOLD_MAX,
  HOLD_MIN,
  VISION_SPREADS,
  visionWidth,
  type ArrowKind,
  type DrawingColor,
  type SpotlightLook,
  type VisionWidth,
} from "@scoutable/shared/lib/clip-drawing";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Stepper } from "@/components/ui/stepper";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { League } from "@scoutable/shared/types/league";
import type { StoredMatch } from "@/types/match";
import { quietControl } from "@/components/ui/filter-button";
import { PopoverTrigger } from "@/components/ui/popover";
import { NamePicker } from "./name-picker";
import { selectedSpot, type DrawSession, type DrawTool } from "./use-draw-session";

const TOOLS: { tool: DrawTool; label: string; key: string; icon: typeof Flashlight }[] = [
  { tool: "spotlight", label: "Spotlight", key: "S", icon: Flashlight },
  { tool: "arrow", label: "Arrow", key: "A", icon: MoveUpRight },
  { tool: "zone", label: "Zone", key: "Z", icon: Waypoints },
  { tool: "wall", label: "Wall", key: "W", icon: BrickWall },
  { tool: "vision", label: "Vision", key: "V", icon: Eye },
  { tool: "text", label: "Text", key: "T", icon: Type },
];

const LOOKS: { look: SpotlightLook; label: string; tip: string }[] = [
  { look: "lamp", label: "Lamp", tip: "Light from above" },
  { look: "ring", label: "Ring", tip: "A ring on the floor" },
  { look: "circle", label: "Circle", tip: "A bright circle around the player" },
];

const WIDTHS: { width: VisionWidth; label: string; tip: string }[] = [
  { width: "narrow", label: "Narrow", tip: "Looking at one thing" },
  { width: "medium", label: "Medium", tip: "Where the player looks" },
  { width: "wide", label: "Wide", tip: "All the player can see" },
];

const KINDS: { kind: ArrowKind; label: string; tip: string }[] = [
  { kind: "cut", label: "Cut", tip: "A player's run" },
  { kind: "pass", label: "Pass", tip: "The ball's path" },
  { kind: "screen", label: "Screen", tip: "Where the screen is set" },
  { kind: "dribble", label: "Dribble", tip: "The ball handler's path" },
];

const COLORS: { color: DrawingColor; label: string }[] = [
  { color: "yellow", label: "Yellow" },
  { color: "white", label: "White" },
  { color: "red", label: "Red" },
  { color: "blue", label: "Blue" },
];

const LOOK_HINTS: Record<SpotlightLook, string> = {
  lamp: "Click at a player's feet to light them from above. Drag the handle to resize.",
  ring: "Click at a player's feet to put a ring around them. Drag the handles to resize or tilt it.",
  circle: "Click a player to spotlight them. Drag the handle to resize.",
};

const HINTS: Record<Exclude<DrawTool, "spotlight">, string> = {
  arrow: "Drag to draw an arrow. Drag the middle handle to bend it.",
  zone: "Click at each player's feet: two make a line, three or more a zone. Press Enter when you're done.",
  wall: "Drag along the floor to put up a wall. Drag the top handle to change its height.",
  vision: "Drag from a player's feet to where they look. Drag the edge handle to widen it.",
  text: "Click where the label goes, type, then press Enter. Drag the corner handle to resize.",
};

/** The kind as it is drawn, in small. */
function KindGlyph({ kind }: { kind: ArrowKind }) {
  const common = { stroke: "currentColor", strokeWidth: 1.6, fill: "none", strokeLinecap: "round" as const };
  return (
    <svg width="22" height="10" viewBox="0 0 22 10" aria-hidden>
      {kind === "cut" && <path d="M1 5 H17" {...common} />}
      {kind === "pass" && <path d="M1 5 H17" {...common} strokeLinecap="butt" strokeDasharray="3 2" />}
      {kind === "screen" && <path d="M1 5 H19 M19 1.5 V8.5" {...common} />}
      {kind === "dribble" && <path d="M1 5 L3 2.5 L5 7.5 L7 2.5 L9 7.5 L11 2.5 L13 5 H17" {...common} />}
      {kind !== "screen" && <path d="M16 2 L21 5 L16 8 Z" fill="currentColor" />}
    </svg>
  );
}

export function DrawBar({
  session,
  match,
  eventId,
  leagues,
  canUndo,
  canRedo,
  onTool,
  onLook,
  onName,
  onArrowKind,
  onVisionSpread,
  onColor,
  onHold,
  onStepped,
  onUndo,
  onRedo,
  onRemove,
  onDone,
}: {
  session: DrawSession;
  /** The clip's game and play: whose names there are to pick from. */
  match: StoredMatch | undefined;
  eventId: number | null;
  leagues: League[];
  canUndo: boolean;
  canRedo: boolean;
  onTool: (tool: DrawTool) => void;
  onLook: (look: SpotlightLook) => void;
  /** The selected spotlight's player (the next one's when none is selected), or null for no name. */
  onName: (player: { name: string; number: string | null } | null) => void;
  onArrowKind: (kind: ArrowKind) => void;
  onVisionSpread: (spread: number) => void;
  onColor: (color: DrawingColor) => void;
  onHold: (seconds: number) => void;
  onStepped: (on: boolean) => void;
  onUndo: () => void;
  onRedo: () => void;
  onRemove: () => void;
  onDone: () => void;
}) {
  const stepped = !!session.drawing.stepped;
  const step = drawingStep(session.drawing);
  const { tool, look, color } = session;
  const [naming, setNaming] = useState(false);
  const at = selectedSpot(session);
  const name = tool !== "spotlight" ? undefined : at ? at.name?.text : session.nextName?.text;

  return (
    <div className="@container flex flex-col gap-2 px-1">
      {/* What to draw, and the way out. Labels give way to their icons in a narrow column, the chosen tool's last. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <SegmentedControl
          size="md"
          aria-label="Tool"
          value={tool}
          onValueChange={onTool}
          options={TOOLS.map(({ tool: t, label, key, icon: Icon }) => ({
            value: t,
            icon: <Icon className={cn(t === tool && "text-primary")} />,
            label: <span className={cn(t !== tool && "hidden @3xl:inline")}>{label}</span>,
            title: `${label} (${key})`,
          }))}
        />
        <div className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="icon-xs" onClick={onUndo} disabled={!canUndo} aria-label="Undo" title="Undo (⌘Z)">
            <Undo2 />
          </Button>
          <Button variant="ghost" size="icon-xs" onClick={onRedo} disabled={!canRedo} aria-label="Redo" title="Redo (⇧⌘Z)">
            <Redo2 />
          </Button>
          <Button variant="ghost" size="xs" onClick={onRemove} aria-label="Remove drawing" title="Remove drawing">
            <Trash2 />
            <span className="hidden @4xl:inline">Remove drawing</span>
          </Button>
          <Button size="xs" className="ml-1" onClick={onDone}>
            Done
          </Button>
        </div>
      </div>
      {/* The tool's own choices on the left, the whole drawing's time on the right. Always there and as high, so nothing jumps. */}
      <div className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-2">
        {tool === "spotlight" && (
          <SegmentedControl
            aria-label="Spotlight look"
            value={look}
            onValueChange={onLook}
            options={LOOKS.map(({ look: l, label, tip }) => ({ value: l, label, title: tip }))}
          />
        )}
        {tool === "vision" && (
          <SegmentedControl
            aria-label="Width"
            value={visionWidth(session.visionSpread) ?? ""}
            onValueChange={(w) => onVisionSpread(VISION_SPREADS[w as VisionWidth])}
            options={WIDTHS.map(({ width, label, tip }) => ({ value: width, label, title: tip }))}
          />
        )}
        {tool === "arrow" && (
          <SegmentedControl
            aria-label="Arrow"
            value={session.arrowKind}
            onValueChange={onArrowKind}
            options={KINDS.map(({ kind, label, tip }, i) => ({
              value: kind,
              label: (
                <>
                  <span className="hidden @2xl:inline">
                    <KindGlyph kind={kind} />
                  </span>
                  {label}
                </>
              ),
              title: `${tip} (${i + 1})`,
            }))}
          />
        )}
        {(tool !== "spotlight" || look === "ring" || name !== undefined) && (
          <div role="radiogroup" aria-label="Colour" className="flex items-center gap-1.5 px-1">
            {COLORS.map(({ color: c, label }) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={color === c}
                aria-label={label}
                title={label}
                onClick={() => onColor(c)}
                className={cn(
                  "size-4.5 rounded-full ring-1 ring-black/30 outline-none transition-transform duration-100 active:scale-90 focus-visible:ring-2 focus-visible:ring-selection",
                  color === c && "ring-2 ring-foreground ring-offset-2 ring-offset-background",
                )}
                style={{ background: DRAWING_COLORS[c] }}
              />
            ))}
          </div>
        )}
        <div className="ml-auto flex items-center gap-3">
          <label className="flex items-center gap-1.5 text-callout text-muted-foreground" title="Show what you drew in the order you drew it">
            One by one
            <Switch checked={stepped} onCheckedChange={onStepped} />
          </label>
          <div className="flex items-center gap-1.5" title="How long the frame holds">
            <span className="hidden text-callout text-muted-foreground @2xl:inline">Hold</span>
            <Stepper
              label="Seconds the frame holds"
              value={session.drawing.hold}
              min={HOLD_MIN}
              max={HOLD_MAX}
              onChange={onHold}
              format={(n) => `${n} s`}
            />
          </div>
        </div>
      </div>
      {/* As high without the player, so the bar keeps its height from tool to tool. */}
      <div className="flex min-h-7 items-center gap-3 text-caption text-muted-foreground">
        {tool === "spotlight" && (
          <NamePicker
            open={naming}
            onOpenChange={setNaming}
            anchor={
              <PopoverTrigger asChild>
                <button
                  type="button"
                  title="Show the player's name under the spotlight"
                  className={cn(quietControl, "max-w-52 shrink-0 px-2", name !== undefined && "text-foreground")}
                >
                  <span className="truncate">{name ?? "Add player name"}</span>
                  <ChevronDown className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                </button>
              </PopoverTrigger>
            }
            match={match}
            eventId={eventId}
            leagues={leagues}
            onPick={(player) => {
              onName(player);
              setNaming(false);
            }}
            onNone={
              name === undefined
                ? undefined
                : () => {
                    onName(null);
                    setNaming(false);
                  }
            }
          />
        )}
        <p className="min-w-0 flex-1">
          {tool !== "spotlight" ? HINTS[tool] : at?.name ? "Drag the name to move it. Click it, then drag its corner to resize it." : LOOK_HINTS[look]}
        </p>
        {step !== undefined && (
          <p className="shrink-0 nums">
            {drawingTurnCount(session.drawing.shapes)} steps, {Number(step.toFixed(1))} s each
          </p>
        )}
      </div>
    </div>
  );
}
