/**
 * The graphics of a highlight's plan as images for the preview: the same PNGs the export burns in
 * (highlight-painter.ts), so the stage shows exactly what the video will. Painted once per look and kept for the
 * session; the stage shows them as <img> over the video (nothing canvas-backed may sit over a video in WKWebView).
 */
import { useEffect, useState } from "react";
import type { HighlightPlan } from "@scoutable/shared/lib/highlight-export-plan";
import { highlightEndCardPng, highlightOverlayPng } from "@/lib/highlight-painter";

const painted = new Map<string, Promise<string | null>>();

function paint(key: string, draw: () => Promise<string>): Promise<string | null> {
  if (!painted.has(key)) painted.set(key, draw().then((b64) => `data:image/png;base64,${b64}`).catch(() => null));
  return painted.get(key)!;
}

/** Image URLs by item id (a clip's overlay) and "end-card". */
export function usePlanImages(plan: HighlightPlan | null): ReadonlyMap<string, string> {
  const [images, setImages] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    if (!plan) return;
    let cancelled = false;
    const jobs = plan.segments.flatMap((s): Promise<[string, string | null]>[] => {
      if (s.kind === "clip" && s.overlay) {
        const o = s.overlay;
        return [paint(JSON.stringify(o), () => highlightOverlayPng(o)).then((url) => [s.itemId, url])];
      }
      if (s.kind === "end") return [paint(`end|${s.line}`, () => highlightEndCardPng(s.line)).then((url) => ["end-card", url])];
      return [];
    });
    void Promise.all(jobs).then((pairs) => {
      if (cancelled) return;
      setImages(new Map(pairs.filter((p): p is [string, string] => p[1] !== null)));
    });
    return () => {
      cancelled = true;
    };
  }, [plan]);
  return images;
}
