/**
 * Club logos (organizations.logo_url, migration 20261212100000_org_logos).
 * A platform admin picks a league crest (a Genius CDN url, saved as is) or
 * uploads an image to the public `org-logos` bucket. Isomorphic: callers pass
 * their platform Supabase client.
 *
 * One object per club at `<org id>/logo`, overwritten on every upload. Storage
 * serves it with an hour's cache, so the saved URL carries a version, as
 * avatars do (lib/avatar.ts).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { versionedAvatarUrl } from "./avatar";

export const ORG_LOGO_BUCKET = "org-logos";
/** The bucket's own limit; checked first so the admin gets a plain message. */
export const ORG_LOGO_MAX_BYTES = 1024 * 1024;
export const ORG_LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

export function orgLogoPath(orgId: string): string {
  return `${orgId}/logo`;
}

/** Why a file can't be a club logo, or null when it can. */
export function orgLogoFileProblem(file: { type: string; size: number }): string | null {
  if (!(ORG_LOGO_TYPES as readonly string[]).includes(file.type)) return "Use a PNG, JPEG or WebP image.";
  if (file.size > ORG_LOGO_MAX_BYTES) return "Use an image under 1 MB.";
  return null;
}

/** Uploads (or replaces) the club's image and returns the URL to save as its logo. */
export async function uploadOrgLogo(
  supabase: SupabaseClient,
  orgId: string,
  file: File,
  now: number = Date.now(),
): Promise<string> {
  const path = orgLogoPath(orgId);
  const { error } = await supabase.storage
    .from(ORG_LOGO_BUCKET)
    .upload(path, file, { upsert: true, contentType: file.type || undefined });
  if (error) throw new Error(`Failed to upload the logo: ${error.message}`);
  const { data } = supabase.storage.from(ORG_LOGO_BUCKET).getPublicUrl(path);
  return versionedAvatarUrl(data.publicUrl, now);
}

/** Sets or clears (null) a club's logo. Platform admins only. */
export async function setOrgLogo(supabase: SupabaseClient, orgId: string, logoUrl: string | null): Promise<void> {
  const { error } = await supabase.rpc("set_org_logo_for_platform", { p_org_id: orgId, p_logo_url: logoUrl });
  if (error) throw new Error(`Failed to save the logo: ${error.message}`);
}

/** The league teams members of each logo-less club picked, for suggestions in /admin. */
export interface OrgCrestPick {
  orgId: string;
  leagueTeamId: string;
  name: string;
  clubName: string | null;
  leagueName: string;
  logoUrl: string;
  picks: number;
}

export async function getOrgCrestPicks(supabase: SupabaseClient): Promise<OrgCrestPick[]> {
  const { data, error } = await supabase.rpc("admin_org_crest_candidates");
  if (error) throw new Error(`Failed to load logo suggestions: ${error.message}`);
  return (data ?? []).map(
    (r: { org_id: string; league_team_id: string; team_name: string; club_name: string | null; league_name: string; logo_url: string; picks: number }) => ({
      orgId: r.org_id,
      leagueTeamId: r.league_team_id,
      name: r.team_name,
      clubName: r.club_name,
      leagueName: r.league_name,
      logoUrl: r.logo_url,
      picks: r.picks,
    }),
  );
}
