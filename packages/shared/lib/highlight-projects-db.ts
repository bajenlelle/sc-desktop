/**
 * Highlight projects in the database (`highlight_projects`, migration
 * 20261202100000): one row per video a person is making, theirs alone in one
 * space, saved as they edit. The document itself is lib/highlight-project.ts.
 * Isomorphic: callers pass their platform Supabase client.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { currentUserId } from "./current-user";
import { HIGHLIGHT_PROJECT_MAX_BYTES, HIGHLIGHT_PROJECT_MAX_ITEMS, parseProject, projectBytes, type HighlightProjectDoc } from "./highlight-project";
import { reportDbError } from "./report";

const TABLE = "highlight_projects";
const COLUMNS = "id, title, revision, content, created_at, updated_at";

export interface HighlightProjectRow {
  id: string;
  title: string;
  revision: number;
  content: HighlightProjectDoc;
  createdAt: string;
  updatedAt: string;
}

interface Raw {
  id: string;
  title: string;
  revision: number;
  content: unknown;
  created_at: string;
  updated_at: string;
}

/** PostgREST's and Postgres's "no such table": a database the migration hasn't reached. */
const MISSING_TABLE = new Set(["PGRST205", "42P01"]);

function read(r: Raw): HighlightProjectRow | null {
  const content = parseProject(r.content);
  if (!content) return null;
  return { id: r.id, title: r.title, revision: r.revision, content, createdAt: r.created_at, updatedAt: r.updated_at };
}

/** What a save may send, else the error token: the table's own checks, told before the write. */
function refuse(content: HighlightProjectDoc): string | null {
  if (content.items.length > HIGHLIGHT_PROJECT_MAX_ITEMS) return "project_too_many_items";
  if (projectBytes(content) > HIGHLIGHT_PROJECT_MAX_BYTES) return "project_too_large";
  return null;
}

const cleanTitle = (title: string) => title.trim().slice(0, 120) || "Highlight";

/** The caller's projects in the space, the last edited first. Empty where the table isn't there yet; throws when the read fails. */
export async function listHighlightProjects(supabase: SupabaseClient, orgId: string): Promise<HighlightProjectRow[]> {
  const { data, error } = await supabase.from(TABLE).select(COLUMNS).eq("org_id", orgId).order("updated_at", { ascending: false });
  if (error) {
    if (MISSING_TABLE.has(error.code ?? "")) return [];
    reportDbError("listHighlightProjects", error);
    throw new Error(`Failed to load highlights: ${error.message}`);
  }
  return ((data ?? []) as Raw[]).flatMap((r) => {
    const row = read(r);
    if (!row) reportDbError("listHighlightProjects", { message: `unreadable project ${r.id}` });
    return row ?? [];
  });
}

/** The project, or null when there's no such project of the caller's. Throws when the read fails or the row can't be read. */
export async function getHighlightProject(supabase: SupabaseClient, id: string): Promise<HighlightProjectRow | null> {
  const { data, error } = await supabase.from(TABLE).select(COLUMNS).eq("id", id).maybeSingle();
  if (error) {
    reportDbError("getHighlightProject", error);
    throw new Error(`Failed to load the highlight: ${error.message}`);
  }
  if (!data) return null;
  const row = read(data as Raw);
  if (!row) {
    reportDbError("getHighlightProject", { message: `unreadable project ${id}` });
    throw new Error("unreadable_project");
  }
  return row;
}

/** A new project in the space; `id` puts back one that was deleted (Undo). Throws the table's refusals as tokens. */
export async function createHighlightProject(
  supabase: SupabaseClient,
  args: { orgId: string; title: string; content: HighlightProjectDoc; id?: string; revision?: number },
): Promise<HighlightProjectRow> {
  const refused = refuse(args.content);
  if (refused) throw new Error(refused);
  const userId = await currentUserId(supabase);
  if (!userId) throw new Error("not_authenticated");
  const { data, error } = await supabase
    .from(TABLE)
    .insert({
      ...(args.id ? { id: args.id } : {}),
      user_id: userId,
      org_id: args.orgId,
      title: cleanTitle(args.title),
      content: args.content,
      ...(args.revision ? { revision: args.revision } : {}),
    })
    .select(COLUMNS)
    .single();
  if (error) {
    reportDbError("createHighlightProject", error);
    throw new Error(`Failed to save the highlight: ${error.message}`);
  }
  return read(data as Raw)!;
}

/**
 * Saves the content over the revision the caller has. "conflict" when the
 * stored project is newer (saved from another computer) or gone; the caller
 * reloads instead of writing over it.
 */
export async function saveHighlightProject(
  supabase: SupabaseClient,
  args: { id: string; revision: number; content: HighlightProjectDoc },
): Promise<{ revision: number; updatedAt: string } | "conflict"> {
  const refused = refuse(args.content);
  if (refused) throw new Error(refused);
  const { data, error } = await supabase
    .from(TABLE)
    .update({ content: args.content, revision: args.revision + 1 })
    .eq("id", args.id)
    .eq("revision", args.revision)
    .select("revision, updated_at");
  if (error) throw new Error(`Failed to save the highlight: ${error.message}`);
  const row = (data as { revision: number; updated_at: string }[] | null)?.[0];
  return row ? { revision: row.revision, updatedAt: row.updated_at } : "conflict";
}

export async function renameHighlightProject(supabase: SupabaseClient, id: string, title: string): Promise<void> {
  const { error } = await supabase.from(TABLE).update({ title: cleanTitle(title) }).eq("id", id);
  if (error) throw new Error(`Failed to rename the highlight: ${error.message}`);
}

export async function deleteHighlightProject(supabase: SupabaseClient, id: string): Promise<void> {
  const { error } = await supabase.from(TABLE).delete().eq("id", id);
  if (error) throw new Error(`Failed to delete the highlight: ${error.message}`);
}
