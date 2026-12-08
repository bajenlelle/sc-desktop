import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A bar of ghost text: the fill of the text colour at a whisper, so it reads in both themes. */
function Bar({ className }: { className: string }) {
  return <span className={cn("block rounded-full bg-fill-2", className)} />;
}

/**
 * The finished shape, very faint: two or three rows (faces, a title, a line,
 * a progress bar) or posters, drawn in the real layout above the title so
 * the empty page already shows what fills it. Still, never shimmering: it is
 * a picture of the future, not a load.
 */
function Ghost({ kind }: { kind: "rows" | "posters" }) {
  if (kind === "posters") {
    return (
      <div aria-hidden className="mb-7 grid w-full max-w-md grid-cols-3 gap-3 opacity-80">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex flex-col gap-2" style={{ opacity: 1 - i * 0.25 }}>
            <span className="block aspect-video w-full rounded-[12px] bg-fill-2" />
            <Bar className="h-2 w-4/5" />
            <Bar className="h-2 w-1/2 bg-fill-1" />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div aria-hidden className="mb-7 w-full max-w-md divide-y divide-separator border-y border-separator text-left">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex min-h-[60px] items-center gap-3 px-1 py-2.5" style={{ opacity: 1 - i * 0.3 }}>
          <span className="flex shrink-0 -space-x-2">
            <span className="size-7 rounded-full bg-fill-3 ring-2 ring-background" />
            <span className="size-7 rounded-full bg-fill-2 ring-2 ring-background" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-2">
            <Bar className={i === 1 ? "h-2.5 w-2/5" : "h-2.5 w-3/5"} />
            <Bar className="h-2 w-1/3 bg-fill-1" />
          </span>
          <Bar className="h-1 w-16 shrink-0" />
        </div>
      ))}
    </div>
  );
}

/**
 * An empty list: the picture of what will be here (a crest, a poster, a
 * player's photo, never an icon in a grey circle when there is something
 * real to show) or the ghost of the finished list, a title that names the
 * place, one line on what fills it, and the next step. Every empty state
 * carries an action or says who acts.
 */
export function EmptyState({
  icon,
  picture,
  ghost,
  title,
  body,
  action,
}: {
  /** A glyph, only when there is no real picture to show. */
  icon?: ReactNode;
  /** The real thing: a team crest, a poster, a photo. Wins over `ghost` and `icon`. */
  picture?: ReactNode;
  /** The list's finished shape, very faint, above the title (Airbnb's Trips). Wins over `icon`. */
  ghost?: "rows" | "posters";
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center select-none">
      {picture ? (
        <div className="mb-5">{picture}</div>
      ) : ghost ? (
        <Ghost kind={ghost} />
      ) : (
        icon && <div className="mb-4 text-muted-foreground [&_svg]:size-8 [&_svg]:stroke-[1.5]">{icon}</div>
      )}
      <p className="type-title text-[24px] text-foreground">{title}</p>
      <p className="mt-2 max-w-sm text-body text-muted-foreground">{body}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
