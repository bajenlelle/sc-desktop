import { useState } from "react";
import { format, parseISO } from "date-fns";
import { CalendarIcon, Check, ChevronsUpDown } from "lucide-react";
import { Crest } from "@/components/crest";
import { Calendar } from "@/components/ui/calendar";
import { quietControl } from "@/components/ui/filter-button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatDate } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { Disclosure } from "./disclosure";

const TEAM_COLORS = [
  { label: "Black", hex: "#111111" },
  { label: "White", hex: "#ffffff" },
  { label: "Grey", hex: "#6b7280" },
  { label: "Red", hex: "#dc2626" },
  { label: "Orange", hex: "#ea580c" },
  { label: "Gold", hex: "#ca8a04" },
  { label: "Green", hex: "#16a34a" },
  { label: "Blue", hex: "#2563eb" },
  { label: "Navy", hex: "#1e3a8a" },
  { label: "Purple", hex: "#7c3aed" },
];

const swatch = (hex: string, size = "size-4") => (
  <span className={cn("shrink-0 rounded-full ring-1 ring-inset ring-black/15", size)} style={{ backgroundColor: hex || "transparent" }} />
);

/** A kit colour: the swatch is the value, the palette the choices. Quiet until hovered or open. */
function ColorWell({ value, onChange, label }: { value: string; onChange: (hex: string) => void; label: string }) {
  const [open, setOpen] = useState(false);
  const current = TEAM_COLORS.find((c) => c.hex === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`${label}: ${current?.label ?? (value ? "custom" : "no colour")}`} className={cn(quietControl, "h-7 gap-2 px-2")}>
          {swatch(value)}
          <span className="text-sm">{current?.label ?? (value ? "Custom" : "None")}</span>
          <ChevronsUpDown className="size-3.5 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-auto p-2">
        <div className="grid grid-cols-5 gap-1.5">
          {TEAM_COLORS.map((c) => (
            <button
              key={c.hex}
              type="button"
              aria-label={c.label}
              aria-pressed={value === c.hex}
              onClick={() => {
                onChange(c.hex);
                setOpen(false);
              }}
              className="flex size-8 items-center justify-center rounded-md outline-none transition-transform duration-100 active:scale-95 focus-visible:ring-2 focus-visible:ring-selection"
            >
              <span className="flex size-6 items-center justify-center rounded-full ring-1 ring-inset ring-black/15" style={{ backgroundColor: c.hex }}>
                {value === c.hex && <Check className={cn("size-3.5 stroke-[3]", c.hex === "#ffffff" ? "text-black" : "text-white")} />}
              </span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** A property: its name on the left, its value on the right, a hairline between rows. */
function Property({ label, htmlFor, children }: { label: React.ReactNode; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-11 items-center gap-4 border-b border-separator/70 last:border-b-0">
      <label htmlFor={htmlFor} className="flex min-w-0 flex-1 items-center gap-2.5 text-sm text-muted-foreground">
        {label}
      </label>
      <div className="flex min-w-0 items-center justify-end">{children}</div>
    </div>
  );
}

export interface TeamProps {
  name: string;
  crest: string | null;
  color: string;
  onColor: (hex: string) => void;
}

/**
 * The game's own properties, folded under one row that shows them at a glance: the title, the day, and each
 * team's kit colour beside its crest (what clips and cards are drawn in). Edited where they are shown;
 * each saves on its own.
 */
export function GameProperties({
  title,
  onTitleChange,
  onTitleCommit,
  date,
  onDate,
  home,
  away,
}: {
  title: string;
  onTitleChange: (title: string) => void;
  onTitleCommit: () => void;
  date: string;
  onDate: (iso: string) => void;
  home: TeamProps;
  away: TeamProps;
}) {
  const team = (t: TeamProps, side: string) => (
    <Property
      label={
        <>
          <Crest url={t.crest} size={22} />
          <span className="truncate text-foreground">{t.name || side}</span>
        </>
      }
    >
      <ColorWell label={`${side} colour`} value={t.color} onChange={t.onColor} />
    </Property>
  );
  return (
    <Disclosure
      title="Game"
      data-section="game"
      summary={
        <>
          <span className="truncate">{date ? formatDate(parseISO(date)) : "No date"}</span>
          {home.color && swatch(home.color, "size-3")}
          {away.color && swatch(away.color, "size-3")}
        </>
      }
    >
      <div className="rounded-lg px-1">
        <Property label="Title" htmlFor="game-title">
          <Input
            id="game-title"
            className="h-8 w-80 max-w-full border-0 bg-transparent px-2 text-right shadow-none ring-0 hover:bg-fill-1 focus-visible:bg-card focus-visible:text-left focus-visible:ring-2 focus-visible:ring-selection"
            value={title}
            onChange={(e) => onTitleChange(e.target.value)}
            onBlur={onTitleCommit}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
        </Property>
        <Property label="Date">
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" className={cn(quietControl, "h-7 gap-2 px-2 text-sm")}>
                <CalendarIcon className="size-4 text-muted-foreground" />
                <span className="nums">{date ? formatDate(parseISO(date)) : "Pick a date"}</span>
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="end">
              <Calendar
                mode="single"
                selected={date ? parseISO(date) : undefined}
                onSelect={(day) => {
                  if (day) onDate(format(day, "yyyy-MM-dd"));
                }}
                autoFocus
              />
            </PopoverContent>
          </Popover>
        </Property>
        {team(home, "Home")}
        {team(away, "Away")}
      </div>
    </Disclosure>
  );
}
