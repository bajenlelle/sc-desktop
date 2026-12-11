import { useCallback } from "react";
import { Keyboard } from "react-native";
import { router } from "expo-router";
import { firstUnwatchedKey } from "@scoutable/shared/lib/watch-queue";
import { trackEvent } from "@/lib/analytics";
import { usePlaylists } from "@/lib/playlists-store";

/**
 * Opening a playlist from a list, the sidebar's Recent rows or the floating
 * pill: from its start, or from the first clip the player hasn't watched.
 * One place for both, so `playlist_opened` is sent the same way everywhere.
 * Opening a playlist puts away a keyboard left up by the search capsule.
 */
export function usePlaylistOpener() {
  const { allPlaylists, clipViews, customById } = usePlaylists();

  const openPlaylist = useCallback((id: string) => {
    trackEvent("playlist_opened", { playlist_id: id, resumed: false });
    Keyboard.dismiss();
    router.push(`/playlists/${id}`);
  }, []);

  const resumePlaylist = useCallback(
    (id: string) => {
      trackEvent("playlist_opened", { playlist_id: id, resumed: true });
      Keyboard.dismiss();
      const pl = allPlaylists.find((p) => p.id === id);
      // A play's or a coach's own clip, keyed as the watch list keys it.
      const firstUnwatched = pl ? firstUnwatchedKey(pl, clipViews, customById) : null;
      if (firstUnwatched) {
        router.push(`/playlists/${id}?resume=${encodeURIComponent(firstUnwatched)}`);
      } else {
        router.push(`/playlists/${id}`);
      }
    },
    [allPlaylists, clipViews, customById],
  );

  return { openPlaylist, resumePlaylist };
}
