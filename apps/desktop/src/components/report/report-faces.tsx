import type { ReportListFace } from "@scoutable/shared/lib/scouting-report-list";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { PlayerPhoto } from "./player-photo";

/**
 * One player of a report as a list shows them: their league portrait with their shirt number on an ink tab
 * across its foot, as players read each other on the court. Without a portrait, the number alone on a quiet
 * fill (never initials).
 */
function Face({ face, photoKey, size, even }: { face: ReportListFace; photoKey: string | undefined; size: number; even?: boolean }) {
  const tab = Math.round(size * 0.42);
  // Side by side (`even`), every face keeps the tab's room so the names under them line up.
  return (
    <span data-face={face.id} data-number={face.number ?? ""} className="relative block shrink-0" style={{ width: size, height: size + (face.number || even ? tab * 0.35 : 0) }}>
      <PlayerPhoto
        photoKey={photoKey}
        px={size}
        className="ring-2 ring-background"
        fallback={
          <span aria-hidden style={{ width: size, height: size }} className="block shrink-0 rounded-full bg-fill-2 ring-2 ring-background" />
        }
      />
      {face.number && (
        <span
          aria-hidden
          style={{ height: tab, minWidth: tab, fontSize: Math.round(tab * 0.78), top: size - tab * 0.65 }}
          className="type-jersey absolute left-1/2 grid -translate-x-1/2 place-items-center rounded-full bg-foreground px-[0.3em] leading-none text-background ring-2 ring-background"
        >
          {face.number}
        </span>
      )}
    </span>
  );
}

/**
 * The players a report is about, by face and number: overlapping in a list row, side by side with the last
 * name under each in a card (`spread`). Hovering names them all ("#7 Alva Berg, #23 Ola Nilsson").
 */
export function ReportFaces({
  faces,
  total,
  photos,
  size = 26,
  spread = false,
  className,
}: {
  faces: readonly ReportListFace[];
  /** How many players the report has, when more than the faces given. */
  total?: number;
  photos: ReadonlyMap<string, string>;
  size?: number;
  spread?: boolean;
  className?: string;
}) {
  if (faces.length === 0) return null;
  const more = Math.max(0, (total ?? faces.length) - faces.length);
  const names = faces.map((f) => (f.number ? `#${f.number} ${f.name}` : f.name)).join(", ") + (more > 0 ? ` and ${more} more` : "");
  if (spread) {
    return (
      <ul aria-label={`Players: ${names}`} className={cn("flex items-start gap-3", className)}>
        {faces.map((f) => (
          <li key={f.id} className="flex w-[3.25rem] flex-col items-center gap-1.5">
            <Face face={f} photoKey={photos.get(f.id)} size={size} even />
            <span className="max-w-full truncate text-caption font-normal text-muted-foreground">{lastName(f.name)}</span>
          </li>
        ))}
        {more > 0 && <li className="self-center text-callout text-muted-foreground nums">+{more}</li>}
      </ul>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span role="img" aria-label={`Players: ${names}`} className={cn("flex items-center", className)}>
          {faces.map((f, i) => (
            <span key={f.id} style={{ marginLeft: i === 0 ? 0 : -Math.round(size * 0.28), zIndex: faces.length - i }} className="relative">
              <Face face={f} photoKey={photos.get(f.id)} size={size} />
            </span>
          ))}
          {more > 0 && <span className="ml-1.5 text-subheadline text-muted-foreground nums">+{more}</span>}
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-72">
        {names}
      </TooltipContent>
    </Tooltip>
  );
}

function lastName(name: string): string {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? parts[parts.length - 1] : name;
}
