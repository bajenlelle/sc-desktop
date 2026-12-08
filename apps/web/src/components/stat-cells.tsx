"use client";

import { Fragment, useCallback } from "react";
import { cn } from "@/lib/utils";
import { DisplayNumber } from "@/components/ui/display-number";

export interface Figure {
  value: number;
  /** The words after the number, in the reader's language: "spellistor", "spelare har tittat". */
  label: string;
}

/**
 * A summary as one sentence of figures: "12 spellistor · 214 klipp · 31
 * spelare har tittat". The numbers are the picture, in the display face; the
 * words stay in the body face. No tiles, no card. Wraps between figures, never
 * inside one.
 */
export function FigureLine({ figures, locale, className }: { figures: Figure[]; locale: string; className?: string }) {
  const format = useCallback((v: number) => Math.round(v).toLocaleString(locale), [locale]);
  return (
    <p className={cn("flex flex-wrap items-baseline gap-x-2.5 gap-y-1 px-0.5 text-body text-muted-foreground", className)}>
      {figures.map((f, i) => (
        <Fragment key={f.label}>
          {i > 0 && (
            <span aria-hidden className="text-muted-foreground/50">
              ·
            </span>
          )}
          <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
            <DisplayNumber value={f.value} format={format} className="text-[40px] text-foreground" />
            <span>{f.label}</span>
          </span>
        </Fragment>
      ))}
    </p>
  );
}
