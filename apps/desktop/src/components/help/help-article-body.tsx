import { Link } from "react-router-dom";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ImageIcon, Info, Lightbulb, TriangleAlert } from "lucide-react";
import type { HelpBlock, HelpCalloutTone, HelpInline } from "@scoutable/shared/lib/help-center";
import { Kbd } from "@/components/ui/kbd";
import { helpImageUrl } from "@/help";
import { cn } from "@/lib/utils";

/**
 * An article's blocks as the Help page draws them: steps as numbered
 * circles, callouts tinted by tone, `key caps` in the app's Kbd, and a
 * screenshot's place held by a quiet placeholder until the file is added.
 */
export function HelpArticleBody({ blocks }: { blocks: HelpBlock[] }) {
  return <div className="flex flex-col gap-4">{blocks.map((block, i) => <Block key={i} block={block} />)}</div>;
}

function Block({ block }: { block: HelpBlock }) {
  switch (block.type) {
    case "heading":
      return block.level === 2 ? (
        <h2 id={block.id} className="mt-4 scroll-mt-20 text-title-3 text-foreground">
          {block.text}
        </h2>
      ) : (
        <h3 id={block.id} className="mt-2 scroll-mt-20 text-headline text-foreground">
          {block.text}
        </h3>
      );
    case "paragraph":
      return (
        <p className="text-body leading-relaxed text-foreground">
          <Inlines inlines={block.inlines} />
        </p>
      );
    case "steps":
      return (
        <ol className="flex flex-col gap-3">
          {block.items.map((item, i) => (
            <li key={i} className="flex gap-3">
              <span
                aria-hidden
                className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/12 text-subheadline font-semibold text-primary nums"
              >
                {i + 1}
              </span>
              <span className="min-w-0 pt-0.5 text-body leading-relaxed text-foreground">
                <Inlines inlines={item} />
              </span>
            </li>
          ))}
        </ol>
      );
    case "list":
      return (
        <ul className="flex flex-col gap-1.5 pl-1">
          {block.items.map((item, i) => (
            <li key={i} className="flex gap-2.5 text-body leading-relaxed text-foreground">
              <span aria-hidden className="mt-[0.6em] size-1.5 shrink-0 rounded-full bg-muted-foreground/60" />
              <span className="min-w-0">
                <Inlines inlines={item} />
              </span>
            </li>
          ))}
        </ul>
      );
    case "callout":
      return <Callout tone={block.tone} inlines={block.inlines} />;
    case "image":
      return <Screenshot alt={block.alt} src={block.src} />;
  }
}

const TONE: Record<HelpCalloutTone, { icon: typeof Info; label: string; className: string; iconClass: string }> = {
  tip: { icon: Lightbulb, label: "Tip", className: "bg-primary/8", iconClass: "text-primary" },
  note: { icon: Info, label: "Note", className: "bg-fill-1", iconClass: "text-muted-foreground" },
  warning: { icon: TriangleAlert, label: "Heads up", className: "bg-warning/12", iconClass: "text-warning" },
};

function Callout({ tone, inlines }: { tone: HelpCalloutTone; inlines: HelpInline[] }) {
  const t = TONE[tone];
  const Icon = t.icon;
  return (
    <div className={cn("flex gap-3 rounded-window px-4 py-3", t.className)}>
      <Icon className={cn("mt-0.5 size-4 shrink-0", t.iconClass)} aria-hidden />
      <p className="min-w-0 text-callout leading-relaxed text-foreground">
        <span className="font-semibold">{t.label}: </span>
        <Inlines inlines={inlines} />
      </p>
    </div>
  );
}

function Screenshot({ alt, src }: { alt: string; src: string | null }) {
  const url = src ? helpImageUrl(src) : null;
  if (url) {
    return (
      <figure className="flex flex-col gap-2">
        <img src={url} alt={alt} className="max-h-[38rem] max-w-full self-start rounded-window ring-1 ring-separator" loading="lazy" draggable={false} />
        {alt && <figcaption className="text-footnote text-muted-foreground">{alt}</figcaption>}
      </figure>
    );
  }
  return (
    <figure
      className="flex aspect-[16/9] w-full flex-col items-center justify-center gap-2 rounded-window border border-dashed border-separator bg-fill-1 px-6 text-center"
      aria-label={alt ? `Screenshot to come: ${alt}` : "Screenshot to come"}
    >
      <ImageIcon className="size-6 text-muted-foreground/70" aria-hidden />
      <figcaption className="max-w-sm text-footnote text-muted-foreground">
        {alt ? `Screenshot: ${alt}` : "Screenshot to come"}
      </figcaption>
    </figure>
  );
}

export function Inlines({ inlines }: { inlines: HelpInline[] }) {
  return (
    <>
      {inlines.map((inline, i) => {
        switch (inline.type) {
          case "text":
            return <span key={i}>{inline.text}</span>;
          case "strong":
            return (
              <strong key={i} className="font-semibold">
                {inline.text}
              </strong>
            );
          case "key":
            return (
              <Kbd key={i} className="mx-0.5 align-[0.1em]">
                {inline.text}
              </Kbd>
            );
          case "link":
            return <HelpLink key={i} href={inline.href} text={inline.text} />;
        }
      })}
    </>
  );
}

const LINK = "text-primary underline-offset-2 hover:underline focus-visible:underline outline-none";

function HelpLink({ href, text }: { href: string; text: string }) {
  if (href.startsWith("help:")) {
    return (
      <Link to={`/help/${href.slice(5)}`} className={LINK}>
        {text}
      </Link>
    );
  }
  if (href.startsWith("/")) {
    return (
      <Link to={href} className={LINK}>
        {text}
      </Link>
    );
  }
  return (
    <a
      href={href}
      className={LINK}
      onClick={(e) => {
        e.preventDefault();
        void openUrl(href);
      }}
    >
      {text}
    </a>
  );
}
