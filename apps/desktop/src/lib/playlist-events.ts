/**
 * Announced on the window when a playlist is created, gets clips or is shared,
 * from any page (the Playlists page, the game view's Collect, Shared playlists),
 * so whatever is mounted elsewhere, like the sidebar's Getting started card,
 * can look again.
 */
export const PLAYLISTS_CHANGED = "playlists-changed";

/** What changed, when the caller knows: the one playlist written (a report's own clips, say). */
export interface PlaylistsChangedDetail {
  playlistId?: string;
}

export function announcePlaylistsChanged(playlistId?: string): void {
  window.dispatchEvent(new CustomEvent<PlaylistsChangedDetail>(PLAYLISTS_CHANGED, { detail: playlistId ? { playlistId } : {} }));
}
