"use client";

/**
 * Client half of the public highlight page. The server component fetches the
 * share (so unfurl bots see real metadata); this one draws it: the video edge
 * to edge on black, the title under it in the display face, and two actions.
 *
 * Spara hands the MP4 itself over: on phones that share files (iOS Safari
 * 15+, Android Chrome) to the native share sheet (Save Video, Instagram,
 * TikTok), so the player never touches a file manager; elsewhere a plain
 * download. Dela shares the page's link instead (the share sheet, or the
 * clipboard where there is none), which unfurls with the poster.
 */
import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Check, Download, Loader2, Share } from "lucide-react";
import { Wordmark } from "@/components/logo";
import { trackEvent } from "@/lib/analytics";
import { BRAND } from "@/lib/brand";
import { useCopy } from "@/lib/i18n";
import { PUBLIC_COPY } from "@/lib/i18n/messages/public";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { videoFileName } from "@scoutable/shared/lib/file-name";

export type HighlightShareResult =
  | { valid: true; title: string; url: string; posterUrl: string | null }
  | { valid: false; reason: "not_found" | "expired" };

/** The footer's "make your own": the players' page on scoutable.se, tagged so these visits can be told apart. */
const MAKE_YOUR_OWN_URL = "https://scoutable.se/players?utm_source=highlight&utm_campaign=share_footer";

export default function HighlightView({ share }: { share: HighlightShareResult }) {
  const t = useCopy(PUBLIC_COPY).highlight;
  const reduced = useReducedMotionSafe();
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    trackEvent("highlight_page_viewed", { valid: share.valid });
    return () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save() {
    if (!share.valid) return;
    setSaving(true);
    try {
      const resp = await fetch(share.url);
      const blob = await resp.blob();
      const file = new File([blob], videoFileName(share.title, { fallback: "Highlight" }), {
        type: "video/mp4",
      });
      if (navigator.canShare?.({ files: [file] })) {
        // No text on purpose: iOS Safari drops the file when text is set.
        await navigator.share({ files: [file], title: share.title });
        // A dismissed share sheet throws, so reaching here means it succeeded.
        trackEvent("highlight_saved", { method: "native_share" });
        return;
      }
      // No file-share support (desktop browsers): download instead.
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = file.name;
      a.click();
      URL.revokeObjectURL(a.href);
      trackEvent("highlight_saved", { method: "download" });
    } catch {
      // Share sheet dismissed or fetch failed: nothing to clean up.
    } finally {
      setSaving(false);
    }
  }

  async function shareLink() {
    if (!share.valid) return;
    const url = window.location.href.split("#")[0];
    if (navigator.share) {
      try {
        await navigator.share({ url, title: share.title });
        trackEvent("highlight_link_shared", { method: "share" });
      } catch {
        // The share sheet was closed.
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      trackEvent("highlight_link_shared", { method: "copy" });
      setCopied(true);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      // No clipboard access: the address bar still has the link.
    }
  }

  const enter = {
    initial: reduced ? { opacity: 0 } : { opacity: 0, y: 16 },
    animate: { opacity: 1, y: 0 },
  };
  const gone = !share.valid ? (share.reason === "expired" ? t.expired : t.notFound) : null;

  return (
    // `dark` scopes the app's dark tokens (and the wordmark's light letters) to the page: it is black in both themes.
    <main className="dark flex min-h-dvh flex-col bg-black text-white [color-scheme:dark]">
      <header className="px-5 pt-[calc(1rem+var(--safe-top))] pb-4">
        <a href="https://scoutable.se" aria-label="Scoutable" className="inline-block py-1">
          <Wordmark className="h-5 w-auto" />
        </a>
      </header>

      {gone ? (
        <motion.section {...enter} transition={springs.gentle} className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center px-5 py-10">
          <h1 className="font-[family-name:var(--font-display)] text-[clamp(40px,11vw,60px)] leading-[0.9] font-extrabold tracking-[-0.01em] [font-stretch:68%] [text-wrap:balance]">
            {gone.title}
          </h1>
          <p className="mt-3 text-[17px] leading-snug text-white/65">{gone.body}</p>
        </motion.section>
      ) : (
        share.valid && (
          <motion.div {...enter} transition={springs.gentle} className="flex flex-col">
            {/* The browser's own controls on purpose: they bring saving,
                AirPlay and picture in picture. playsInline keeps iOS from
                jumping to full screen on tap. No forced aspect ratio: masters
                are 16:9 or 9:16 (vertical export) and the element sizes to
                whichever it gets on the black page; max-h keeps a portrait
                video from pushing the title and actions off screen. */}
            <video
              src={share.url}
              poster={share.posterUrl ?? undefined}
              controls
              playsInline
              preload="metadata"
              className="block max-h-[76dvh] w-full bg-black object-contain"
            />

            <div className="mx-auto w-full max-w-xl px-5 pt-6">
              <h1 className="font-[family-name:var(--font-display)] text-[clamp(34px,10vw,56px)] leading-[0.9] font-extrabold tracking-[-0.01em] uppercase [font-stretch:66%] [overflow-wrap:anywhere] [text-wrap:balance]">
                {share.title}
              </h1>

              <div className="mt-6 flex flex-col gap-1 min-[30rem]:flex-row min-[30rem]:items-center min-[30rem]:gap-3">
                <button
                  type="button"
                  onClick={save}
                  disabled={saving}
                  className="flex h-[52px] items-center justify-center gap-2 rounded-full px-8 text-[16px] font-semibold outline-none transition-[transform,opacity] duration-100 active:scale-[0.97] disabled:opacity-70 focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
                  style={{ background: BRAND.cyan, color: BRAND.ink }}
                >
                  {saving ? <Loader2 className="size-[18px] animate-spin" /> : <Download className="size-[18px]" />}
                  {saving ? t.preparing : t.save}
                </button>
                <button
                  type="button"
                  onClick={shareLink}
                  className="flex h-11 items-center justify-center gap-2 rounded-full px-5 text-[16px] font-medium text-white/80 outline-none transition-[color,transform] duration-100 hover:text-white active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-white/60"
                >
                  {copied ? <Check className="size-[18px]" /> : <Share className="size-[18px]" />}
                  <span aria-live="polite">{copied ? t.copied : t.share}</span>
                </button>
              </div>
            </div>
          </motion.div>
        )
      )}

      <footer className="mt-auto px-5 pt-12 pb-[calc(1.5rem+var(--safe-bottom))] text-center">
        <a
          href={MAKE_YOUR_OWN_URL}
          onClick={() => trackEvent("highlight_footer_clicked")}
          target="_blank"
          rel="noreferrer"
          className="text-[14px] text-white/55 underline-offset-4 transition-colors duration-100 hover:text-white hover:underline"
        >
          {t.makeYourOwn}
        </a>
      </footer>
    </main>
  );
}
