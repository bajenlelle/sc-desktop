import { useCallback, useEffect, useState } from "react";
import { sourcePlaylists, type SourcePlaylist } from "@scoutable/shared/lib/playlist-source";
import { listPlaylists } from "@/lib/playlists-db";
import { PLAYLISTS_CHANGED, type PlaylistsChangedDetail } from "@/lib/playlist-events";

/**
 * The coach's playlists in a space a report can take clips from (lib/playlist-source.ts), read when the
 * Add clips source is first asked for and again when the app says another playlist changed. `orgId` null reads
 * nothing (the source is off). `exceptId` leaves out the playlist being added to. A failed first read is
 * `failed` (Try again); a failed refresh keeps what is shown.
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
    listPlaylists(orgId, { throwOnError: true })
      .then((lists) => {
        if (!live) return;
        setRows(sourcePlaylists(lists, exceptId));
        setLoadedFor(orgId);
      })
      .catch(() => {
        if (!live) return;
        // A refresh that fails keeps the list shown (and the playlist open in it); only a first read says so.
        setLoadedFor((was) => {
          if (was !== orgId) setFailed(true);
          return was;
        });
      });
    return () => {
      live = false;
    };
  }, [orgId, exceptId, round]);

  useEffect(() => {
    if (orgId === null) return;
    // Another playlist changed (the game view collected into one, say): read again. The playlist being added to
    // (the report's own clips, written on every add) is never in the list, so its own writes read nothing.
    const again = (e: Event) => {
      if ((e as CustomEvent<PlaylistsChangedDetail>).detail?.playlistId === exceptId) return;
      setRound((n) => n + 1);
    };
    window.addEventListener(PLAYLISTS_CHANGED, again);
    return () => window.removeEventListener(PLAYLISTS_CHANGED, again);
  }, [orgId, exceptId]);

  const retry = useCallback(() => {
    setFailed(false);
    setRound((n) => n + 1);
  }, []);

  return { rows, loading: orgId !== null && loadedFor !== orgId && !failed, failed, retry };
}
