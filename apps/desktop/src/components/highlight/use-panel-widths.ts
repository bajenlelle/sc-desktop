/**
 * The highlight editor's side panels, dragged wider or narrower (2026-12-05): the Plays view's list, and the Timeline
 * view's plays list and inspector. Widths are px, kept per panel on this computer (lib/prefs.ts).
 *
 * The preview between them never gets narrower than MIN_PREVIEW: on a narrow window the panels give up width first,
 * down to their minimums, and get it back when the window grows (what was dragged is kept, only what's shown shrinks).
 */
import { useCallback, useLayoutEffect, useState } from "react";
import { getHighlightPanelWidth, setHighlightPanelWidth, type HighlightPanel } from "@/lib/prefs";

const REM = 16;
export const MIN_PREVIEW = 22 * REM;

export interface PanelLimits {
  default: number;
  min: number;
  max: number;
}

export const PANEL_LIMITS: Record<HighlightPanel, PanelLimits> = {
  "review-list": { default: 21 * REM, min: 18 * REM, max: 32 * REM },
  "timeline-plays": { default: 18 * REM, min: 15 * REM, max: 28 * REM },
  "timeline-inspector": { default: 16 * REM, min: 14 * REM, max: 26 * REM },
};

const clamp = (v: number, { min, max }: PanelLimits) => Math.min(max, Math.max(min, v));

const stored = (panel: HighlightPanel) => clamp(getHighlightPanelWidth(panel) ?? PANEL_LIMITS[panel].default, PANEL_LIMITS[panel]);

/**
 * The widths the panels show at, given the room: each as dragged, unless the preview would get under MIN_PREVIEW;
 * then they shrink together, in proportion to what each can give, never under their minimums.
 */
export function fitPanels(room: number, panels: { width: number; min: number }[]): number[] {
  const want = panels.reduce((s, p) => s + p.width, 0);
  const over = want + MIN_PREVIEW - room;
  if (over <= 0 || room <= 0) return panels.map((p) => p.width);
  const give = panels.reduce((s, p) => s + (p.width - p.min), 0);
  if (give <= 0) return panels.map((p) => p.min);
  const k = Math.min(1, over / give);
  return panels.map((p) => p.width - (p.width - p.min) * k);
}

/** `ref` goes on the editor's grid (a callback ref: the grid appears once the highlight has loaded). */
export function usePanelWidths() {
  const [el, ref] = useState<HTMLElement | null>(null);
  const [widths, setWidths] = useState<Record<HighlightPanel, number>>(() => ({
    "review-list": stored("review-list"),
    "timeline-plays": stored("timeline-plays"),
    "timeline-inspector": stored("timeline-inspector"),
  }));
  const [room, setRoom] = useState(0);

  useLayoutEffect(() => {
    if (!el) return;
    setRoom(el.clientWidth);
    const observer = new ResizeObserver(() => setRoom(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);

  /** While dragging: shown at once, saved when `save` (the release). */
  const setWidth = useCallback((panel: HighlightPanel, width: number, save: boolean) => {
    const w = clamp(width, PANEL_LIMITS[panel]);
    setWidths((all) => (all[panel] === w ? all : { ...all, [panel]: w }));
    if (save) setHighlightPanelWidth(panel, w === PANEL_LIMITS[panel].default ? null : w);
  }, []);

  /** The shown widths of these panels, side by side in this room. */
  const shown = (panels: HighlightPanel[]) =>
    fitPanels(room, panels.map((p) => ({ width: widths[p], min: PANEL_LIMITS[p].min })));

  /**
   * How wide `panel` may be dragged now: its own maximum, or less if the preview would get under MIN_PREVIEW beside
   * the `others` as shown.
   */
  const maxFor = (panel: HighlightPanel, others: number) =>
    room > 0 ? Math.max(PANEL_LIMITS[panel].min, Math.min(PANEL_LIMITS[panel].max, room - others - MIN_PREVIEW)) : PANEL_LIMITS[panel].max;

  return { ref, widths, shown, setWidth, maxFor };
}
