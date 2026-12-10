import { useState } from "react";
import type { ReportFrameRequest } from "@scoutable/shared/lib/report-clip-source";
import { useReportFrame } from "@/lib/report-frames";
import { isLocalPath } from "@/lib/stream";
import { cn } from "@/lib/utils";

/**
 * A still of the game's video at a second, as an image: drawn by ffmpeg from a file on this computer, or from
 * a remote copy (the sample game) through a hidden video let go at once (lib/report-frames.ts). Never a
 * <video> of its own: the tip-off picker on the same page plays the file, and two decoders on one file is how
 * paused frames go black (lib/release-video.ts). A cloud game's signed copy has no still; the fallback shows.
 */
export function frameRequest(videoUrl: string | null | undefined, at: number | null): ReportFrameRequest | null {
  if (!videoUrl || at === null || !Number.isFinite(at)) return null;
  const t = Math.max(0, Math.round(at * 10) / 10);
  if (isLocalPath(videoUrl)) return { kind: "local", path: videoUrl, at: t };
  if (videoUrl.startsWith("https://")) return { kind: "shared", url: videoUrl, at: t };
  return null;
}

/** The still over `fallback`, faded in once it has loaded; `fallback` alone while there is none. */
export function FrameStill({
  request,
  wanted = true,
  fallback,
  className,
  children,
}: {
  request: ReportFrameRequest | null;
  /** false holds the grab back (the file isn't known to be readable yet). */
  wanted?: boolean;
  fallback?: React.ReactNode;
  className?: string;
  /** Drawn over the picture (a status over a missing file). */
  children?: React.ReactNode;
}) {
  const url = useReportFrame(request, wanted && !!request);
  const [loaded, setLoaded] = useState<string | null>(null);
  const shown = !!url && loaded === url;
  return (
    <div className={cn("relative overflow-hidden bg-fill-1 ring-1 ring-separator", className)}>
      <div aria-hidden className={cn("absolute inset-0 flex items-center justify-center transition-opacity duration-200", shown && "opacity-0")}>
        {fallback}
      </div>
      {url && (
        <img
          key={url}
          src={url}
          alt=""
          draggable={false}
          onLoad={() => setLoaded(url)}
          data-frame-still
          className={cn("absolute inset-0 size-full object-cover transition-opacity duration-300 motion-reduce:transition-none", shown ? "opacity-100" : "opacity-0")}
        />
      )}
      {children}
    </div>
  );
}
