"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion, type PanInfo } from "framer-motion";
import { Dialog as DialogPrimitive } from "radix-ui";
import { Download, Share, X } from "lucide-react";
import { trackEvent } from "@/lib/analytics";
import { canvasToFile } from "@/lib/story-card";
import { springs, scrimVariants, useReducedMotionSafe } from "@/lib/motion";
import { usePortalContainer } from "@/lib/portal-container";
import type { PlayerCopy } from "@/lib/player-copy";

type Kind = "season" | "game";

/**
 * The Story card, shown the way it will be posted: full screen on a deep tone
 * of the player's colour, the card itself large in the middle, one white
 * action under it. Drawn when it opens; a shimmering card holds its place
 * meanwhile. Drag down (or the close button, or Escape) to put it away.
 */
export function ShareCardDialog({
  open,
  onOpenChange,
  kind,
  fileName,
  paint,
  paintSticker,
  colour,
  t,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: Kind;
  fileName: string;
  /** Draws the card on the canvas it is given. */
  paint: (canvas: HTMLCanvasElement) => Promise<void>;
  /** Draws the transparent sticker version (Strava's Sticker Stats). */
  paintSticker?: (canvas: HTMLCanvasElement) => Promise<void>;
  /** The player's colour (the jersey's): the backdrop is a deep tone of it. */
  colour: string;
  t: PlayerCopy;
}) {
  const reduced = useReducedMotionSafe();
  const container = usePortalContainer();
  // One drawing per opening and attempt; "making" is derived (no result for this key yet).
  const [attempt, setAttempt] = useState(0);
  const [variant, setVariant] = useState<"card" | "sticker">("card");
  const sticker = variant === "sticker" && !!paintSticker;
  const name = sticker ? fileName.replace(/\.png$/, "-sticker.png") : fileName;
  const key = open ? `${kind}#${name}#${attempt}` : null;
  const [result, setResult] = useState<{ key: string; file: File | null; url: string | null } | null>(null);

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    let url: string | null = null;
    const canvas = document.createElement("canvas");
    (sticker ? paintSticker! : paint)(canvas)
      .then(() => canvasToFile(canvas, name))
      .then((file) => {
        if (cancelled) return;
        url = URL.createObjectURL(file);
        setResult({ key, file, url });
      })
      .catch(() => {
        if (!cancelled) setResult({ key, file: null, url: null });
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
    // `paint` changes identity every render; the key says when to draw again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const settled = result && result.key === key ? result : null;
  const file = settled?.file ?? null;
  const canShareFile = !!file && typeof navigator !== "undefined" && !!navigator.canShare?.({ files: [file] });

  async function share() {
    if (!file) return;
    try {
      // No text on purpose: iOS Safari drops the file when text is set.
      await navigator.share({ files: [file] });
      trackEvent("story_card_shared", { kind, method: "share" });
    } catch {
      // The share sheet was closed.
    }
  }

  function save() {
    if (!settled?.url || !file) return;
    const a = document.createElement("a");
    a.href = settled.url;
    a.download = file.name;
    a.click();
    trackEvent("story_card_shared", { kind, method: "download" });
  }

  function onDragEnd(_: unknown, info: PanInfo) {
    if (info.offset.y > 140 || info.velocity.y > 600) onOpenChange(false);
  }

  const backdrop = `radial-gradient(120% 70% at 50% 35%, color-mix(in srgb, ${colour} 55%, #06080b) 0%, color-mix(in srgb, ${colour} 22%, #050608) 70%)`;
  const primary =
    "flex h-12 w-full max-w-[320px] items-center justify-center gap-2 rounded-full bg-white text-[16px] font-semibold text-[#111] outline-none transition-transform duration-100 active:scale-[0.97] disabled:opacity-60 focus-visible:ring-2 focus-visible:ring-white/60";

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open && (
          <DialogPrimitive.Portal forceMount container={container}>
            <DialogPrimitive.Overlay forceMount asChild>
              <motion.div
                variants={scrimVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
                className="fixed inset-0 z-50"
                style={{ background: backdrop }}
              />
            </DialogPrimitive.Overlay>
            <DialogPrimitive.Content forceMount asChild aria-describedby={undefined}>
              <motion.div
                initial={reduced ? { opacity: 0 } : { opacity: 0, y: 40 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduced ? { opacity: 0 } : { opacity: 0, y: 60 }}
                transition={springs.gentle}
                drag={reduced ? false : "y"}
                dragConstraints={{ top: 0, bottom: 0 }}
                dragElastic={{ top: 0.05, bottom: 0.9 }}
                onDragEnd={onDragEnd}
                className="fixed inset-0 z-50 flex flex-col items-center px-6 pt-[calc(var(--safe-top)+0.75rem)] pb-[calc(var(--safe-bottom)+1.25rem)] text-white outline-none"
              >
                <div className="flex w-full max-w-md items-center justify-between">
                  <DialogPrimitive.Close
                    className="flex size-10 items-center justify-center rounded-full bg-white/12 text-white outline-none backdrop-blur-md transition-[background-color,transform] duration-100 hover:bg-white/20 active:scale-95 focus-visible:ring-2 focus-visible:ring-white/60"
                    aria-label={t.cancel}
                  >
                    <X className="size-5" />
                  </DialogPrimitive.Close>
                  <DialogPrimitive.Title className="text-[15px] font-semibold">
                    {kind === "season" ? t.cardTitleSeason : t.cardTitleGame}
                  </DialogPrimitive.Title>
                  <span className="size-10" aria-hidden />
                </div>

                {paintSticker && (
                  <div role="radiogroup" aria-label={t.cardVariant} className="mt-3 flex rounded-full bg-white/12 p-1 backdrop-blur-md">
                    {(["card", "sticker"] as const).map((v) => (
                      <button
                        key={v}
                        type="button"
                        role="radio"
                        aria-checked={variant === v}
                        onClick={() => setVariant(v)}
                        className={
                          "h-8 rounded-full px-4 text-[14px] font-semibold outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-white/60 " +
                          (variant === v ? "bg-white text-[#111]" : "text-white/80 hover:text-white")
                        }
                      >
                        {v === "card" ? t.variantCard : t.variantSticker}
                      </button>
                    ))}
                  </div>
                )}

                {/* The card: as large as the screen allows, 9:16, floating. */}
                <div className="flex min-h-0 w-full flex-1 items-center justify-center py-5">
                  <motion.div
                    initial={reduced ? false : { scale: 0.94, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ ...springs.gentle, delay: reduced ? 0 : 0.05 }}
                    className={
                      sticker
                        ? "relative aspect-[1080/760] w-full max-w-md"
                        : "relative aspect-[9/16] h-full max-h-[640px] overflow-hidden rounded-[22px] shadow-[0_30px_80px_-20px_rgba(0,0,0,0.65),0_0_0_1px_rgba(255,255,255,0.08)]"
                    }
                    style={sticker ? undefined : { background: colour }}
                  >
                    <AnimatePresence initial={false}>
                      {settled?.url ? (
                        <motion.img
                          key="card"
                          src={settled.url}
                          alt=""
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          transition={{ duration: 0.25 }}
                          className={sticker ? "absolute inset-0 size-full object-contain" : "absolute inset-0 size-full object-cover"}
                          draggable={false}
                        />
                      ) : settled ? (
                        <div key="failed" className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-6 text-center text-[15px] text-white/85">
                          {t.makeFailed}
                          <button
                            type="button"
                            onClick={() => setAttempt((a) => a + 1)}
                            className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-[#111] active:scale-[0.97]"
                          >
                            {t.tryAgain}
                          </button>
                        </div>
                      ) : (
                        <div key="making" className="absolute inset-0" aria-label={t.making} role="status">
                          <div className="absolute inset-x-[7%] top-[11%] h-[47%] rounded-[14px] bg-white/90" />
                          <div className="absolute inset-x-[7%] top-[62%] h-[5%] w-[60%] rounded-md bg-white/25" />
                          <div className="absolute inset-x-[7%] top-[70%] h-[4%] w-[80%] rounded-md bg-white/20" />
                          {!reduced && (
                            <motion.div
                              className="absolute inset-y-0 -left-1/2 w-1/2 bg-gradient-to-r from-transparent via-white/25 to-transparent"
                              animate={{ x: ["0%", "300%"] }}
                              transition={{ duration: 1.2, repeat: Infinity, ease: "easeInOut" }}
                            />
                          )}
                        </div>
                      )}
                    </AnimatePresence>
                  </motion.div>
                </div>

                <div className="flex w-full flex-col items-center gap-2">
                  <p className="pb-1 text-[14px] text-white/70">{sticker ? t.stickerHint : t.cardHint}</p>
                  {canShareFile ? (
                    <>
                      <button type="button" onClick={share} className={primary}>
                        <Share className="size-[18px]" />
                        {t.share}
                      </button>
                      <button
                        type="button"
                        onClick={save}
                        className="flex h-11 items-center gap-2 rounded-full px-4 text-[15px] font-medium text-white/85 outline-none transition-colors duration-100 hover:text-white active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-white/60"
                      >
                        <Download className="size-4" />
                        {t.save}
                      </button>
                    </>
                  ) : (
                    <button type="button" onClick={save} disabled={!file} className={primary}>
                      <Download className="size-[18px]" />
                      {t.save}
                    </button>
                  )}
                </div>
              </motion.div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        )}
      </AnimatePresence>
    </DialogPrimitive.Root>
  );
}
