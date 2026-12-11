/**
 * Desktop wrapper — binds the platform Supabase client to the shared custom clips lib.
 * All logic lives in @scoutable/shared/lib/custom-clips-db.
 */
import { createClient } from "@/lib/supabase/client";
import * as db from "@scoutable/shared/lib/custom-clips-db";
import type { CustomClip } from "@scoutable/shared/lib/custom-clip";

const c = () => createClient();

export const listCustomClips = (orgId: string, matchIds: readonly string[]) => db.listCustomClips(c(), orgId, matchIds);
export const createCustomClip = (clip: db.NewCustomClip) => db.createCustomClip(c(), clip);
export const updateCustomClip = (clip: Pick<CustomClip, "id" | "start" | "end">, change: db.CustomClipChange) => db.updateCustomClip(c(), clip, change);
export const deleteCustomClip = (id: string) => db.deleteCustomClip(c(), id);
export const listCustomClipsByIds = (ids: readonly string[]) => db.listCustomClipsByIds(c(), ids);
