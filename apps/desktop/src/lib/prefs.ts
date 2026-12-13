/**
 * Small localStorage-backed preferences, matching the app's existing
 * raw-localStorage pattern (scoutable_active_org_id etc.).
 */

const EXPORT_WATERMARK_OFF = "scoutable_export_watermark_off";

/**
 * Color-theme slots — one remembered theme id per light/dark mode, so the
 * mode toggle (sidebar sun/moon, macOS Appearance menu, OS change under
 * "system") swaps between the user's two picks. Validation against the
 * registry happens in ColorThemeProvider; the inline boot script in
 * index.html reads these same keys, so rename them in both places or not
 * at all.
 */
const THEME_SLOT_KEYS = {
  dark: "scoutable_theme_dark",
  light: "scoutable_theme_light",
} as const;

export function getColorThemeSlot(mode: "dark" | "light"): string | null {
  return localStorage.getItem(THEME_SLOT_KEYS[mode]);
}

export function setColorThemeSlot(mode: "dark" | "light", themeId: string): void {
  localStorage.setItem(THEME_SLOT_KEYS[mode], themeId);
}

/**
 * Whether the user disabled the watermark on "Save to computer" exports.
 * Only honored for pro/franchise plans — callers gate on tier, and the
 * send-to-phone path ignores it entirely (always watermarked).
 */
export function getExportWatermarkDisabled(): boolean {
  return localStorage.getItem(EXPORT_WATERMARK_OFF) === "1";
}

export function setExportWatermarkDisabled(disabled: boolean): void {
  if (disabled) {
    localStorage.setItem(EXPORT_WATERMARK_OFF, "1");
  } else {
    localStorage.removeItem(EXPORT_WATERMARK_OFF);
  }
}

/**
 * "Has this user ever exported a playlist on this device" — drives the
 * Getting Started export step, which leaves no server trace. Namespaced per
 * user: the legacy un-namespaced `scoutable_has_exported` key pre-checked the
 * step for every later account on a shared machine, so it is deliberately
 * ignored (not migrated, not deleted).
 */
export type ExportFormat = "16:9" | "9:16";

/** Last format picked in the export dialog — surfaced as a hint, not a default. */
export function getLastExportFormat(): ExportFormat | null {
  const v = localStorage.getItem("scoutable_last_export_format");
  return v === "16:9" || v === "9:16" ? v : null;
}

export function setLastExportFormat(format: ExportFormat): void {
  localStorage.setItem("scoutable_last_export_format", format);
}

/** The highlight editor's two views: the plays in the video (Review) or the timeline. */
export type HighlightView = "review" | "timeline";

/** The view the user had a highlight in last, on this computer; Review until they pick. */
export function getHighlightView(userId: string | undefined): HighlightView {
  try {
    return userId && localStorage.getItem(`scoutable_highlight_view:${userId}`) === "timeline" ? "timeline" : "review";
  } catch {
    return "review";
  }
}

export function setHighlightView(userId: string | undefined, view: HighlightView): void {
  if (!userId) return;
  try {
    localStorage.setItem(`scoutable_highlight_view:${userId}`, view);
  } catch {
    // Not kept: the next highlight opens on Review.
  }
}

/** The highlight editor's side panels, as wide as they were dragged on this computer (px). */
export type HighlightPanel = "review-list" | "timeline-plays" | "timeline-inspector";

export function getHighlightPanelWidth(panel: HighlightPanel): number | null {
  try {
    const v = Number(localStorage.getItem(`scoutable_highlight_panel:${panel}`));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

export function setHighlightPanelWidth(panel: HighlightPanel, width: number | null): void {
  try {
    if (width === null) localStorage.removeItem(`scoutable_highlight_panel:${panel}`);
    else localStorage.setItem(`scoutable_highlight_panel:${panel}`, String(Math.round(width)));
  } catch {
    // Not kept: the panel opens at its usual width next time.
  }
}

export function getHasExported(userId: string | undefined): boolean {
  return !!userId && localStorage.getItem(`scoutable_has_exported:${userId}`) === "1";
}

export function setHasExported(userId: string | undefined): void {
  if (userId) localStorage.setItem(`scoutable_has_exported:${userId}`, "1");
}

/**
 * Whether this user has seen the editor's one-time "Play a clip to check the
 * timing" tip on this device. Per user, like the export flag above.
 */
export function getSyncTipSeen(userId: string | undefined): boolean {
  try {
    return !!userId && localStorage.getItem(`scoutable_sync_tip_seen:${userId}`) === "1";
  } catch {
    return false;
  }
}

export function setSyncTipSeen(userId: string | undefined): void {
  try {
    if (userId) localStorage.setItem(`scoutable_sync_tip_seen:${userId}`, "1");
  } catch {
    // Storage is full or off: the tip shows again next time, which is harmless.
  }
}

/**
 * Whether this user is done with the first-import guide on this device: they
 * skipped it, finished it, or had already imported a game. Per user, like the
 * flags above. It only stops the guide starting by itself; "Show guide" on the
 * Import game page still opens it.
 */
export function getImportGuideDone(userId: string | undefined): boolean {
  try {
    return !!userId && localStorage.getItem(`scoutable_import_guide_done:${userId}`) === "1";
  } catch {
    return false;
  }
}

export function setImportGuideDone(userId: string | undefined): void {
  try {
    if (userId) localStorage.setItem(`scoutable_import_guide_done:${userId}`, "1");
  } catch {
    // Storage is full or off: the guide may start again next time, which is harmless.
  }
}

/**
 * Where the Add clips sheet was last left for a playlist: the games and the
 * teams picked in it, so the next round starts there. This computer only;
 * a missing or unreadable value is null. An older build wrote one `gameId`.
 */
export interface AddClipsScope {
  gameIds: string[];
  teams: string[];
}

const addClipsScopeKey = (playlistId: string) => `scoutable_add_clips_scope:${playlistId}`;

export function getAddClipsScope(playlistId: string): AddClipsScope | null {
  try {
    const raw = JSON.parse(localStorage.getItem(addClipsScopeKey(playlistId)) ?? "null") as unknown;
    if (typeof raw !== "object" || raw === null) return null;
    const { gameIds, gameId, teams } = raw as Record<string, unknown>;
    const ids = Array.isArray(gameIds) ? gameIds.filter((g): g is string => typeof g === "string") : [];
    if (ids.length === 0 && typeof gameId === "string") ids.push(gameId);
    if (ids.length === 0) return null;
    return { gameIds: ids, teams: Array.isArray(teams) ? teams.filter((t): t is string => typeof t === "string") : [] };
  } catch {
    return null;
  }
}

export function setAddClipsScope(playlistId: string, scope: AddClipsScope): void {
  try {
    // `gameId` too, so a build still on the old shape starts on the first game.
    localStorage.setItem(addClipsScopeKey(playlistId), JSON.stringify({ gameIds: scope.gameIds, gameId: scope.gameIds[0], teams: scope.teams }));
  } catch {
    // Storage is full or off: the sheet starts by its other rules next time.
  }
}

/**
 * Where a report's Add clips takes clips from, Games or Playlists
 * (docs/scouting-reports.md, "Adding clips"): the last choice, on this
 * computer, for every report. Games when unset or unreadable.
 */
export type AddClipsSource = "games" | "playlists";

const ADD_CLIPS_SOURCE_KEY = "scoutable_add_clips_source";

export function getAddClipsSource(): AddClipsSource {
  try {
    return localStorage.getItem(ADD_CLIPS_SOURCE_KEY) === "playlists" ? "playlists" : "games";
  } catch {
    return "games";
  }
}

export function setAddClipsSource(source: AddClipsSource): void {
  try {
    localStorage.setItem(ADD_CLIPS_SOURCE_KEY, source);
  } catch {
    // Storage is full or off: Games next time.
  }
}

/**
 * The playlist a game's plays were last collected into (the game view's
 * "Adding to"). Per game, on this computer; never guessed when missing.
 */
const collectTargetKey = (matchId: string) => `scoutable_collect_target:${matchId}`;

export function getCollectTarget(matchId: string): string | null {
  try {
    return localStorage.getItem(collectTargetKey(matchId));
  } catch {
    return null;
  }
}

export function setCollectTarget(matchId: string, playlistId: string | null): void {
  try {
    if (playlistId) localStorage.setItem(collectTargetKey(matchId), playlistId);
    else localStorage.removeItem(collectTargetKey(matchId));
  } catch {
    // Storage is full or off: the coach picks the playlist again next time.
  }
}

/** Whether this user has used the game view's timeline on this device: its one-line hint goes then. */
export function getGameTimelineTipSeen(userId: string | undefined): boolean {
  try {
    return !!userId && localStorage.getItem(`scoutable_game_timeline_tip_seen:${userId}`) === "1";
  } catch {
    return false;
  }
}

export function setGameTimelineTipSeen(userId: string | undefined): void {
  try {
    if (userId) localStorage.setItem(`scoutable_game_timeline_tip_seen:${userId}`, "1");
  } catch {
    // Storage is full or off: the hint shows again next time, which is harmless.
  }
}
