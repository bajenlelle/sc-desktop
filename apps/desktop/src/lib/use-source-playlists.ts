import { useCallback, useEffect, useState } from "react";
import { sourcePlaylists, type SourcePlaylist } from "@scoutable/shared/lib/playlist-source";
import { listPlaylists } from "@/lib/playlists-db";
import { PLAYLISTS_CHANGED } from "@/lib/playlist-events";

/**
 * The coach's playlists in a space a report can take clips from (lib/playlist-source.ts), read when the
 * Add clips source is first asked for and again when the app says its playlists changed. `orgId` null reads
 * nothing (the source is off). `exceptId` leaves out the playlist being added to.
 */
export function useSourcePlaylists(orgId: string | null, exceptId: string): {
  rows: SourcePlaylist[];
  /** Until the list for this space is in (also the render the source is first asked for in). */
  loading: boolean;
  failed: boolean;
  retry: () => void;
} {
  const [rows, setRows] = useState<SourcePlaylist[]>([]);
  // The space whose list is in: loading is derived from it, so the render that first asks for the list already says so.
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (orgId === null) return;
    let live = true;
    setFailed(false);
    listPlaylists(orgId)
      .then((lists) => {
        if (!live) return;
        setRows(sourcePlaylists(lists, exceptId));
        setLoadedFor(orgId);
      })
      .catch(() => {
        if (!live) return;
        setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [orgId, exceptId, round]);

  useEffect(() => {
    if (orgId === null) return;
    const again = () => setRound((n) => n + 1);
    window.addEventListener(PLAYLISTS_CHANGED, again);
    return () => window.removeEventListener(PLAYLISTS_CHANGED, again);
  }, [orgId]);

  const retry = useCallback(() => {
    setFailed(false);
    setRound((n) => n + 1);
  }, []);

  return { rows, loading: orgId !== null && loadedFor !== orgId && !failed, failed, retry };
}
