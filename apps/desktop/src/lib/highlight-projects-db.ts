/**
 * Desktop wrapper — binds the platform Supabase client to the shared
 * highlight projects lib (@scoutable/shared/lib/highlight-projects-db).
 */
import { createClient } from "@/lib/supabase/client";
import * as db from "@scoutable/shared/lib/highlight-projects-db";

const c = () => createClient();

export type { HighlightProjectRow } from "@scoutable/shared/lib/highlight-projects-db";

export const listHighlightProjects = (orgId: string) => db.listHighlightProjects(c(), orgId);
export const getHighlightProject = (id: string) => db.getHighlightProject(c(), id);
export const createHighlightProject = (args: Parameters<typeof db.createHighlightProject>[1]) => db.createHighlightProject(c(), args);
export const saveHighlightProject = (args: Parameters<typeof db.saveHighlightProject>[1]) => db.saveHighlightProject(c(), args);
export const renameHighlightProject = (id: string, title: string) => db.renameHighlightProject(c(), id, title);
export const deleteHighlightProject = (id: string) => db.deleteHighlightProject(c(), id);
