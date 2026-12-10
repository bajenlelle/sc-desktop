import { FolderOpen, Loader2 } from "lucide-react";
import type { StepState } from "@scoutable/shared/lib/game-setup";
import { videoKind } from "@scoutable/shared/lib/library-summary";
import { displayFolder } from "@scoutable/shared/lib/video-relink";
import { formatSpan } from "@/components/quarter-sync";
import { RelinkVideosDialog } from "@/components/relink-videos-dialog";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { IS_MACOS } from "@/lib/platform";
import type { VideoFileStatus } from "@/lib/video-probe";
import type { StoredMatch } from "@/types/match";
import { SetupStep } from "./setup-step";

const REVEAL = IS_MACOS ? "Show in Finder" : "Show in folder";

/** What the file is, once read: its length and frame rate (lib/video-frames.ts probeVideo). */
export interface VideoFacts {
  durationS: number | null;
  fps: number | null;
}

/** Where a moved file was found by looking near its old folder before asking (lib/find-moved-video.ts). */
export type MovedSearch =
  | { state: "idle" }
  | { state: "searching" }
  /** `verified`: the same length as the file the game was synced on. */
  | { state: "found"; path: string; verified: boolean }
  | { state: "none" };

/**
 * Step 1: the game's video. Linked and playing: the file, its length, frame rate and folder, Change and Show in
 * Finder. Missing: where it was last, and either the same file found nearby (Use it) or Locate, plus every
 * missing game at once when there are others. Nothing yet: Choose video. A cloud or the sample game's video
 * needs nothing.
 */
export function VideoStep({
  match,
  state,
  status,
  facts,
  lengthBefore,
  search,
  otherMissing,
  onChoose,
  onUse,
  onReveal,
  onRelinkedAll,
}: {
  match: StoredMatch;
  state: StepState;
  status: VideoFileStatus | null;
  facts: VideoFacts | null;
  /** The length the sync was made on, for where the missing file was. */
  lengthBefore: number | null;
  search: MovedSearch;
  /** Other games in this space whose files are missing too: Find missing videos takes them all. */
  otherMissing: StoredMatch[];
  onChoose: () => void;
  onUse: (path: string) => void;
  onReveal: () => void;
  onRelinkedAll: () => void;
}) {
  const url = match.videoUrl;
  const fileName = url ? url.split(/[\\/]/).pop() || url : null;

  if (match.isDemo) {
    return <SetupStep n={1} state="done" title="Sample game video" meta="Streams from Scoutable" data-step="video" />;
  }
  if (url && videoKind(match) === "cloud") {
    return (
      <SetupStep
        n={1}
        state="done"
        title="Cloud video"
        meta={[facts?.durationS ? formatSpan(facts.durationS) : null, "Plays from the cloud, on any computer"].filter(Boolean).join(" · ")}
        data-step="video"
        actions={
          <Button variant="outline" size="sm" onClick={onChoose}>
            Change…
          </Button>
        }
      />
    );
  }
  if (!url) {
    return (
      <SetupStep
        n={1}
        state={state}
        title="Choose the game’s video"
        meta="The file stays on this computer"
        data-step="video"
        actions={
          <Button variant="outline" size="sm" onClick={onChoose}>
            Choose video…
          </Button>
        }
      />
    );
  }
  if (status === "missing") {
    const found = search.state === "found" ? search.path : null;
    return (
      <SetupStep
        n={1}
        state="error"
        tone="error"
        title={`Can’t find ${fileName}`}
        meta={
          found ? (
            <span className="text-foreground">
              Found in {displayFolder(found)}
              {search.state === "found" && search.verified && " · same length"}
            </span>
          ) : search.state === "searching" ? (
            <span className="flex items-center gap-1.5">
              <Loader2 className="size-3.5 animate-spin" />
              Looking nearby…
            </span>
          ) : (
            ["Last in " + displayFolder(url), lengthBefore ? formatSpan(lengthBefore) : null].filter(Boolean).join(" · ")
          )
        }
        data-step="video"
        actions={
          <>
            {otherMissing.length > 0 && <RelinkVideosDialog missing={[match, ...otherMissing]} onRelinked={onRelinkedAll} />}
            {found ? (
              <>
                <Button variant="outline" size="sm" onClick={onChoose}>
                  Locate…
                </Button>
                <Button variant="outline" size="sm" onClick={() => onUse(found)}>
                  Use this file
                </Button>
              </>
            ) : (
              <Button variant="outline" size="sm" onClick={onChoose}>
                Locate…
              </Button>
            )}
          </>
        }
      />
    );
  }
  if (status === "unreadable") {
    return (
      <SetupStep
        n={1}
        state="error"
        tone="error"
        title={`No access to ${fileName}`}
        meta="Choose it again to let Scoutable read it"
        data-step="video"
        actions={
          <Button variant="outline" size="sm" onClick={onChoose}>
            Choose again…
          </Button>
        }
      />
    );
  }
  const local = !url.startsWith("http");
  const meta =
    status === null
      ? "Looking for the file…"
      : [
          facts?.durationS ? formatSpan(facts.durationS) : null,
          facts?.fps ? `${Math.round(facts.fps * 100) / 100} fps` : null,
          local ? displayFolder(url) : null,
        ]
          .filter(Boolean)
          .join(" · ");
  return (
    <SetupStep
      n={1}
      state={state}
      title={fileName}
      meta={meta}
      data-step="video"
      actions={
        <>
          {local && status === "ok" && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={REVEAL} onClick={onReveal}>
                  <FolderOpen />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{REVEAL}</TooltipContent>
            </Tooltip>
          )}
          <Button variant="outline" size="sm" onClick={onChoose}>
            Change…
          </Button>
        </>
      }
    />
  );
}
