/**
 * Framings kept by recording (supabase/migrations/20261202110000_highlight_framings.sql): what Claude saw of a
 * player in a play's frames, found again by the recording's fingerprint, so a play is framed once whoever opens
 * it. Only the fingerprint, the play's ids, the sampled stretch and the observation are sent.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { framedFromObservation } from "./highlight-frame-client";
import { sampleTimes, type ClipObservation } from "./highlight-framing";
import type { FramingResult } from "./highlight-project";
import { isFingerprintMatch, type VideoFingerprint } from "./video-fingerprint";

/** Bump when the framing prompt changes what an observation means: older rows are then ignored. */
export const FRAMING_PROMPT_VERSION = 1;

export interface KeptFraming {
  /** The stretch of the recording that was sampled, absolute seconds. */
  window: { start: number; end: number };
  observation: ClipObservation;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const numOrNull = (v: unknown): v is number | null => v === null || (typeof v === "number" && Number.isFinite(v));

/** A stored observation, or null when it isn't one this build reads. */
export function parseObservation(raw: unknown): ClipObservation | null {
  if (!isObj(raw) || !Array.isArray(raw.frames)) return null;
  const frames = raw.frames.filter(
    (f): f is ClipObservation["frames"][number] => isObj(f) && typeof f.image === "number" && numOrNull(f.x) && typeof f.cameraCut === "boolean",
  );
  if (frames.length !== raw.frames.length || frames.length === 0) return null;
  if (!numOrNull(raw.releaseImage) || !numOrNull(raw.rimX) || !numOrNull(raw.madeImage)) return null;
  if (raw.identity !== "sure" && raw.identity !== "likely" && raw.identity !== "unsure") return null;
  return { frames, releaseImage: raw.releaseImage, rimX: raw.rimX, madeImage: raw.madeImage, identity: raw.identity, note: typeof raw.note === "string" ? raw.note : "" };
}

/** The player's kept framings in this recording, by the play's event id: the closest match for each play. */
export async function findHighlightFramings(supabase: SupabaseClient, fp: VideoFingerprint, personId: string): Promise<Map<number, KeptFraming>> {
  const { data, error } = await supabase.rpc("find_highlight_framings", {
    p_duration_ms: fp.durationMs,
    p_hashes: fp.hashes,
    p_person_id: personId,
    p_prompt_version: FRAMING_PROMPT_VERSION,
  });
  if (error) throw new Error(`Failed to look up kept framings: ${error.message}`);
  const out = new Map<number, KeptFraming>();
  for (const r of Array.isArray(data) ? data : []) {
    if (!isObj(r) || typeof r.event_id !== "number" || out.has(r.event_id) || !Array.isArray(r.distances)) continue;
    const distances = r.distances.filter((d): d is number => typeof d === "number");
    if (!isFingerprintMatch(distances, typeof r.duration_delta_ms === "number" ? r.duration_delta_ms : 0)) continue;
    const observation = parseObservation(r.observation);
    if (!observation || typeof r.window_start !== "number" || typeof r.window_end !== "number") continue;
    out.set(r.event_id, { window: { start: r.window_start, end: r.window_end }, observation });
  }
  return out;
}

/** Keeps a play's framing for the next time. */
export async function saveHighlightFraming(
  supabase: SupabaseClient,
  fp: VideoFingerprint,
  personId: string,
  eventId: number,
  kept: KeptFraming,
): Promise<void> {
  const { error } = await supabase.rpc("save_highlight_framing", {
    p_fingerprint_key: fp.key,
    p_duration_ms: fp.durationMs,
    p_hashes: fp.hashes,
    p_person_id: personId,
    p_event_id: eventId,
    p_window_start: kept.window.start,
    p_window_end: kept.window.end,
    p_observation: kept.observation,
    p_prompt_version: FRAMING_PROMPT_VERSION,
  });
  if (error) throw new Error(`Failed to keep the framing: ${error.message}`);
}

/** A kept framing as the project takes it: the same pan a new call would give for that stretch. */
export function keptToResult(kept: KeptFraming, cropWFrac: number, shot: boolean): FramingResult {
  const times = sampleTimes(kept.window.start, kept.window.end);
  const framed = framedFromObservation(times, kept.observation, cropWFrac, shot);
  return { ...framed, shotMissing: shot && kept.observation.releaseImage == null };
}
