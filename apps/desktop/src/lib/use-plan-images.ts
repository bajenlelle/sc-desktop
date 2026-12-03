/**
 * The graphics of a highlight's plan as images for the preview: the same PNGs the export burns in
 * (highlight-painter.ts), so the stage shows exactly what the video will. Painted once per look and kept for the
 * session; the stage shows them as <img> over the video (nothing canvas-backed may sit over a video in WKWebView).
 */
import { useEffect, useState } from "react";
import type { HighlightPlan } from "@scoutable/shared/lib/highlight-export-plan";
import { highlightCardPng, highlightEndCardPng, highlightOverlayPng, highlightTextPng } from "@/lib/highlight-painter";

const painted = new Map<string, Promise<string | null>>();

function paint(key: string, draw: () => Promise<string>): Promise<string | null> {
  if (!painted.has(key)) painted.set(key, draw().then((b64) => `data:image/png;base64,${b64}`).catch(() => null));
  return painted.get(key)!;
}

/** A clip's own text as an image, and the source seconds it shows between. */
export interface TimedImage {
  url: string;
  srcFrom: number;
  srcTo: number;
}

/** The images of the user's texts, by clip id. */
export function usePlanTexts(plan: HighlightPlan | null): ReadonlyMap<string, TimedImage[]> {
  const [texts, setTexts] = useState<ReadonlyMap<string, TimedImage[]>>(new Map());
  useEffect(() => {
    if (!plan) return;
    let cancelled = false;
    const f = plan.format;
    const jobs = plan.segments.flatMap((s) =>
      s.kind === "clip"
        ? s.texts.map((t) => paint(`text|${f}|${t.pos}|${t.text}`, () => highlightTextPng(t.text, t.pos, f)).then((url) => ({ itemId: s.itemId, url, srcFrom: t.srcFrom, srcTo: t.srcTo })))
        : [],
    );
    void Promise.all(jobs).then((done) => {
      if (cancelled) return;
      const out = new Map<string, TimedImage[]>();
      for (const d of done) if (d.url) out.set(d.itemId, [...(out.get(d.itemId) ?? []), { url: d.url, srcFrom: d.srcFrom, srcTo: d.srcTo }]);
      setTexts(out);
    });
    return () => {
      cancelled = true;
    };
  }, [plan]);
  return texts;
}

/** Image URLs by item id (a clip's overlay, a card) and "end-card". */
export function usePlanImages(plan: HighlightPlan | null): ReadonlyMap<string, string> {
  const [images, setImages] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    if (!plan) return;
    let cancelled = false;
    const f = plan.format;
    const jobs = plan.segments.flatMap((s): Promise<[string, string | null]>[] => {
      if (s.kind === "clip" && s.overlay) {
        const o = s.overlay;
        return [paint(`${f}|${JSON.stringify(o)}`, () => highlightOverlayPng(o, f)).then((url) => [s.itemId, url])];
      }
      if (s.kind === "card") return [paint(`card|${f}|${JSON.stringify(s.card)}`, () => highlightCardPng(s.card, f)).then((url) => [s.itemId, url])];
      if (s.kind === "end") return [paint(`end|${f}|${s.line}`, () => highlightEndCardPng(s.line, f)).then((url) => ["end-card", url])];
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
