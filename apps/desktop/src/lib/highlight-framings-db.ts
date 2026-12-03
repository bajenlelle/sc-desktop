/**
 * Desktop wrapper — binds the platform Supabase client to the shared
 * kept-framings lib (@scoutable/shared/lib/highlight-framings-db).
 */
import { createClient } from "@/lib/supabase/client";
import * as db from "@scoutable/shared/lib/highlight-framings-db";
import type { VideoFingerprint } from "@scoutable/shared/lib/video-fingerprint";

const c = () => createClient();

export type { KeptFraming } from "@scoutable/shared/lib/highlight-framings-db";
export { keptToResult } from "@scoutable/shared/lib/highlight-framings-db";

export const findHighlightFramings = (fp: VideoFingerprint, personId: string) => db.findHighlightFramings(c(), fp, personId);
export const saveHighlightFraming = (fp: VideoFingerprint, personId: string, eventId: number, kept: db.KeptFraming) =>
  db.saveHighlightFraming(c(), fp, personId, eventId, kept);
