import type { ReactNode } from "react";

/**
 * An empty list: the picture of what will be here (a crest, a poster, a
 * player's photo, never an icon in a grey circle when there is something
 * real to show), a title that names the place, one line on what fills it,
 * and the next step. Every empty state carries an action or says who acts.
 */
export function EmptyState({
  icon,
  picture,
  title,
  body,
  action,
}: {
  /** A glyph, only when there is no real picture to show. */
  icon?: ReactNode;
  /** The real thing: a team crest, a poster, a photo. Wins over `icon`. */
  picture?: ReactNode;
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center select-none">
      {picture ? (
        <div className="mb-5">{picture}</div>
      ) : (
        icon && <div className="mb-4 text-muted-foreground [&_svg]:size-8 [&_svg]:stroke-[1.5]">{icon}</div>
      )}
      <p className="font-[family-name:var(--font-display)] text-[26px] leading-tight font-bold text-foreground [font-stretch:80%]">{title}</p>
      <p className="mt-2 max-w-sm text-body text-muted-foreground">{body}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
