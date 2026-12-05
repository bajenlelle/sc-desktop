/**
 * Highlight shares — rendered highlight MP4s hosted behind an unguessable
 * share id for the "send to phone" flow. Isomorphic: callers pass their
 * platform Supabase client.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { clipBounds, computeVideoTime } from "./clip-timing";
import { DRAWING_RENDER_VERSION, drawingShapeKey, type ClipDrawing } from "./clip-drawing";
import type { SlowSection } from "./clip-timeline";
import type { SyncPoint } from "../types/match";
import { CARD_RENDER_VERSION } from "./card-layout";
import { CAPTION_RENDER_VERSION } from "./clip-caption";
import { cardContent, type StatsCardSpec } from "./stats-card";

export interface HighlightShare {
  id: string;
  title: string;
  r2Url: string;
  createdAt: string;
  expiresAt: string;
}

/**
 * R2 keys for a share's artifacts. The .jpg poster sits beside the .mp4
 * under highlights/{userId}/ so the Cloudflare lifecycle rule and the
 * GDPR delete-account prefix sweep cover both without changes.
 */
export function highlightShareKeys(
  userId: string,
  shareId: string
): { video: string; poster: string } {
  return {
    video: `highlights/${userId}/${shareId}.mp4`,
    poster: `highlights/${userId}/${shareId}.jpg`,
  };
}

export type HighlightAspect = "16:9" | "9:16";

/** Structural subset of the desktop's ExportSegment that shapes the render. */
export type HighlightContentSegment =
  | {
      kind: "clip";
      matchId: string;
      event: { eventId: number; realWorldTime?: string; period?: number };
      /** The match's sync point at key time — it positions the cut, so it's part of the content. */
      syncPoint?: SyncPoint;
      preRollOffset?: number;
      postRollOffset?: number;
      cropKeyframes?: { t: number; cx: number }[];
      /** The coach's note, burned in as a pill for the whole clip. */
      note?: string;
      /** Drawings and slow motion, burned in as held frames and slowed stretches. */
      drawings?: ClipDrawing[];
      slowMotion?: SlowSection[];
      /** App-drawn PNGs over the clip (a player highlight's name and labels), keyed by their content. */
      overlays?: { pngBase64: string; from?: number; to?: number }[];
    }
  /** A stretch of a video by its own seconds (a highlight project's clip): its ends position the cut. */
  | {
      kind: "range";
      matchId: string;
      start: number;
      end: number;
      volume?: number;
      cropKeyframes?: { t: number; cx: number }[];
      drawings?: ClipDrawing[];
      slowMotion?: SlowSection[];
      overlays?: { pngBase64: string; from?: number; to?: number }[];
    }
  | { kind: "text"; text: string; durationSeconds: number; card?: StatsCardSpec }
  /** An app-drawn still (a player highlight's end card), keyed by its content. */
  | { kind: "image"; pngBase64: string; durationSeconds: number; unmarked?: boolean };

/** cyrb53 — small, fast, deterministic 53-bit string hash (public domain). */
export function cyrb53(str: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** The drawings and slow motion a clip's render shows, within its window; "" when none. */
function effectsKey(drawings: ClipDrawing[] | undefined, slows: SlowSection[] | undefined, window: { start: number; end: number } | null): string {
  if (!window) return "";
  const shown = (drawings ?? [])
    .filter((d) => d.t > window.start + 0.1 && d.t < window.end - 0.1)
    .sort((a, b) => a.t - b.t)
    .map((d) => `${d.t.toFixed(2)}@${d.hold}${d.stepped ? "+" : ""}:${d.shapes.map(drawingShapeKey).join(",")}`)
    .join("/");
  const slowed = (slows ?? [])
    .filter((s) => s.t < window.end && s.t + s.length > window.start)
    .sort((a, b) => a.t - b.t)
    .map((s) => `${s.t.toFixed(2)}+${s.length}@${s.rate}`)
    .join(",");
  return `${shown ? `|d${DRAWING_RENDER_VERSION}:${shown}` : ""}${slowed ? `|s:${slowed}` : ""}`;
}

/**
 * Fingerprint of exactly what a send-to-phone render contains: clip
 * identities IN ORDER, each clip's computed in-video time (sync-dependent —
 * a re-synced game re-cuts every clip, so a sync edit must invalidate the
 * link; that gap was the v1→v2 bump), roll settings, cards as drawn — and, for
 * 9:16 only, the crop-pan keyframes (pans don't shape a widescreen render,
 * so a pan edit must not invalidate a 16:9 link), and each clip's note as
 * the pill draws it (with the pill's drawing version; a clip without a
 * note keeps the key it always had), and the drawings and slow-motion
 * sections inside the clip's window (a clip without them keeps its key).
 * Reuse requires an identical key, so
 * any relevant edit between sends re-renders instead of serving a stale
 * link. Watermark is deliberately outside the key — this surface is always
 * watermarked.
 */
export function highlightContentKey(
  segments: HighlightContentSegment[],
  preRoll: number,
  postRoll: number,
  aspect: HighlightAspect
): string {
  const parts = segments.map((s) => {
    // Cards are keyed on what they draw (plus the drawing's version), so
    // re-reading unchanged numbers keeps the link and a new look renews it.
    if (s.kind === "text") {
      const drawn = s.card ? JSON.stringify(cardContent(s.card)) : s.text;
      return `${s.card ? "s" : "t"}|${s.durationSeconds}|${drawn}|r${CARD_RENDER_VERSION}`;
    }
    if (s.kind === "image") return `i|${s.durationSeconds}|${cyrb53(s.pngBase64)}${s.unmarked ? "|u" : ""}`;
    const overlayKey = (list: { pngBase64: string; from?: number; to?: number }[] | undefined) =>
      (list ?? []).map((o) => `${o.from ?? ""}-${o.to ?? ""}:${cyrb53(o.pngBase64)}`).join(",");
    const panKey = (kfs: { t: number; cx: number }[] | undefined) =>
      aspect === "9:16" ? (kfs ?? []).map((k) => `${k.t.toFixed(3)}:${k.cx.toFixed(4)}`).join(",") : "";
    if (s.kind === "range") {
      const window = { start: s.start, end: s.end };
      const overlays = overlayKey(s.overlays);
      const level = s.volume !== undefined && s.volume !== 1 ? `|v${s.volume.toFixed(3)}` : "";
      return `r|${s.matchId}|${s.start.toFixed(3)}|${s.end.toFixed(3)}|${panKey(s.cropKeyframes)}${effectsKey(s.drawings, s.slowMotion, window)}${overlays ? `|o:${overlays}` : ""}${level}`;
    }
    const videoTime = s.syncPoint ? computeVideoTime(s.event, s.syncPoint) : null;
    const note = s.note?.trim();
    // A clip without overlays keeps the key it always had.
    const overlays = (s.overlays ?? []).map((o) => `${o.from ?? ""}-${o.to ?? ""}:${cyrb53(o.pngBase64)}`).join(",");
    return `c|${s.matchId}|${s.event.eventId}|${videoTime?.toFixed(1) ?? "x"}|${
      s.preRollOffset ?? 0
    }|${s.postRollOffset ?? 0}|${
      aspect === "9:16"
        ? (s.cropKeyframes ?? [])
            .map((k) => `${k.t.toFixed(3)}:${k.cx.toFixed(4)}`)
            .join(",")
        : ""
    }${note ? `|n${CAPTION_RENDER_VERSION}:${note}` : ""}${effectsKey(
      s.drawings,
      s.slowMotion,
      videoTime === null ? null : clipBounds(videoTime, preRoll, postRoll, s.preRollOffset ?? 0, s.postRollOffset ?? 0),
    )}${overlays ? `|o:${overlays}` : ""}`;
  });
  return cyrb53(`v2|${preRoll}|${postRoll}|${parts.join(";")}`);
}

/**
 * Insert a share row. The caller supplies the id so the R2 key
 * (highlights/{userId}/{id}.mp4) and the row can agree before upload.
 */
export async function createHighlightShare(
  supabase: SupabaseClient,
  share: {
    id: string;
    playlistId?: string;
    title: string;
    r2Url: string;
    r2Key: string;
    clipCount: number;
    posterUrl?: string;
    posterKey?: string;
    aspect: HighlightAspect;
    contentKey: string;
  }
): Promise<void> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  const { error } = await supabase.from("highlight_shares").insert({
    id: share.id,
    user_id: user.id,
    playlist_id: share.playlistId ?? null,
    title: share.title,
    r2_url: share.r2Url,
    r2_key: share.r2Key,
    clip_count: share.clipCount,
    poster_url: share.posterUrl ?? null,
    poster_key: share.posterKey ?? null,
    aspect: share.aspect,
    content_key: share.contentKey,
  });
  if (error) throw new Error(`Failed to create highlight share: ${error.message}`);
}

/**
 * Newest non-expired share the caller created for a playlist with the SAME
 * aspect and content fingerprint — reuse is only ever an exact match, so a
 * changed playlist (or an edited crop pan) re-renders automatically. Legacy
 * rows have content_key NULL and never match.
 */
export async function getMyShareForPlaylist(
  supabase: SupabaseClient,
  playlistId: string,
  aspect: HighlightAspect,
  contentKey: string
): Promise<{ id: string; createdAt: string } | null> {
  const { data, error } = await supabase
    .from("highlight_shares")
    .select("id, created_at")
    .eq("playlist_id", playlistId)
    .eq("aspect", aspect)
    .eq("content_key", contentKey)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return { id: data.id as string, createdAt: data.created_at as string };
}

/**
 * Newest non-expired share the caller made without a playlist (a player's highlight video) with the same aspect and
 * content fingerprint: the same plays, framing and graphics. Exact match only, like getMyShareForPlaylist.
 */
export async function getMyShareByContentKey(
  supabase: SupabaseClient,
  aspect: HighlightAspect,
  contentKey: string
): Promise<{ id: string; createdAt: string } | null> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data, error } = await supabase
    .from("highlight_shares")
    .select("id, created_at")
    .eq("user_id", user.id)
    .is("playlist_id", null)
    .eq("aspect", aspect)
    .eq("content_key", contentKey)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return { id: data.id as string, createdAt: data.created_at as string };
}

/** Whether the caller ever sent a highlight video (one made without a playlist) to their phone. */
export async function hasSentHighlight(supabase: SupabaseClient): Promise<boolean> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return false;
  const { count, error } = await supabase
    .from("highlight_shares")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id)
    .is("playlist_id", null);
  return !error && (count ?? 0) > 0;
}

/** Anonymous-safe lookup used by the public /h/{id} page. */
export async function getHighlightShare(
  supabase: SupabaseClient,
  id: string
): Promise<
  | { valid: true; title: string; url: string; posterUrl: string | null; createdAt: string }
  | { valid: false; reason: "not_found" | "expired" }
> {
  const { data, error } = await supabase.rpc("get_highlight_share", { p_id: id });
  if (error) throw new Error(`Failed to load highlight: ${error.message}`);
  const r = data as {
    valid: boolean;
    reason?: string;
    title?: string;
    url?: string;
    poster_url?: string | null;
    created_at?: string;
  };
  if (!r.valid) return { valid: false, reason: (r.reason as "not_found" | "expired") ?? "not_found" };
  return { valid: true, title: r.title!, url: r.url!, posterUrl: r.poster_url ?? null, createdAt: r.created_at! };
}
