/**
 * One highlight project in the editor: its document, ⌘Z / ⇧⌘Z over every edit, and its saves.
 *
 * An edit (`edit`) is a step of the history and is saved a moment after it; a change the app makes on its own
 * (`system`: a clip's framing arriving, the clips moved with a game's fixed sync) is saved but isn't a step. Saves
 * go one at a time per project, each from the revision the last one left, so a second computer that saved since
 * makes this one stop and offer to load that copy instead of writing over it.
 *
 * The document, its history and any unsaved edits are kept per project in this module, not in the hook: leaving
 * the editor and coming back shows the project at once, with its undo, and a save still running when the editor
 * closed is waited for before the project is read again.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { healGames, rebaseProject, type HighlightProjectDoc } from "@scoutable/shared/lib/highlight-project";
import { emptyHistory, pushEdit, takeRedo, takeUndo, type Edit, type History } from "@scoutable/shared/lib/playlist-history";
import type { StoredMatch } from "@scoutable/shared/types/match";
import { trackEvent } from "@/lib/analytics";
import { getHighlightProject, renameHighlightProject, saveHighlightProject } from "@/lib/highlight-projects-db";
import { Sentry } from "@/lib/sentry";

export type ProjectStatus = "loading" | "ready" | "missing" | "error";
export type SaveState = "saved" | "saving" | "failed" | "conflict";

const SAVE_DELAY_MS = 600;
const SAVE_ERROR_TOAST = "highlight-save";
/** One toast for undo and redo: a new one replaces the last. */
const UNDO_TOAST = "highlight-undo";

interface Held {
  title: string;
  revision: number;
  doc: HighlightProjectDoc;
  history: History<Edit<HighlightProjectDoc>>;
  /** The games' sync and merges have been applied since it was read. */
  rebased: boolean;
}

const held = new Map<string, Held>();
const dirty = new Set<string>();
const writing = new Map<string, Promise<SaveOutcome>>();

type SaveOutcome = "saved" | "skipped" | "conflict" | { error: unknown };

function write(id: string): Promise<SaveOutcome> {
  const before = writing.get(id) ?? Promise.resolve<SaveOutcome>("skipped");
  const run = before.then(async (): Promise<SaveOutcome> => {
    const h = held.get(id);
    if (!h || !dirty.has(id)) return "skipped";
    dirty.delete(id);
    const doc = h.doc;
    try {
      const res = await saveHighlightProject({ id, revision: h.revision, content: doc });
      if (res === "conflict") {
        dirty.add(id);
        return "conflict";
      }
      const now = held.get(id);
      if (now) held.set(id, { ...now, revision: res.revision });
      return "saved";
    } catch (error) {
      dirty.add(id);
      return { error };
    }
  });
  writing.set(id, run);
  void run.then(() => {
    if (writing.get(id) === run) writing.delete(id);
  });
  return run;
}

/** Forgets a project kept here: deleted, or to be read afresh. */
export function forgetHighlightProject(id: string) {
  held.delete(id);
  dirty.delete(id);
}

/** The project's games as the rebase reads them. */
function gameMap(games: readonly StoredMatch[]) {
  return new Map(games.map((g) => [g.id, { syncPoint: g.syncPoint, events: g.events }]));
}

export function useHighlightProject(projectId: string, games: readonly StoredMatch[] | null) {
  const [state, setState] = useState<Held | null>(() => held.get(projectId) ?? null);
  const [status, setStatus] = useState<ProjectStatus>(() => (held.has(projectId) ? "ready" : "loading"));
  const [saveState, setSaveState] = useState<SaveState>(() => (dirty.has(projectId) ? "saving" : "saved"));
  const [reloads, setReloads] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const save = useCallback(async (id: string) => {
    if (mounted.current) setSaveState("saving");
    const outcome = await write(id);
    if (!mounted.current) return;
    if (outcome === "conflict") {
      setSaveState("conflict");
      toast.error("This highlight changed on another computer", {
        id: SAVE_ERROR_TOAST,
        description: "Your latest changes here aren't saved.",
        action: { label: "Load that version", onClick: () => { forgetHighlightProject(id); setReloads((n) => n + 1); } },
        duration: Infinity,
      });
      return;
    }
    if (typeof outcome === "object") {
      setSaveState("failed");
      const message = outcome.error instanceof Error ? outcome.error.message : String(outcome.error);
      toast.error(message === "project_too_large" ? "This highlight is too big to save" : "Couldn't save the highlight", {
        id: SAVE_ERROR_TOAST,
        description: message === "project_too_large" ? "Take some clips out, then it saves again." : "It's kept here. Try again.",
        action: { label: "Try again", onClick: () => void save(id) },
      });
      return;
    }
    toast.dismiss(SAVE_ERROR_TOAST);
    if (!dirty.has(id)) setSaveState("saved");
  }, []);

  const flush = useCallback(
    (id: string) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      if (dirty.has(id)) void save(id);
    },
    [save],
  );

  // Read the project (after a save still running), and flush when leaving it.
  useEffect(() => {
    let cancelled = false;
    const cached = held.get(projectId);
    setState(cached ?? null);
    setStatus(cached ? "ready" : "loading");
    if (!cached || !dirty.has(projectId)) {
      void (async () => {
        try {
          await writing.get(projectId);
          // Unsaved edits made here meanwhile are newer than anything stored.
          if (dirty.has(projectId)) return;
          const row = await getHighlightProject(projectId);
          // An edit made while it was read is newer than the row.
          if (cancelled || dirty.has(projectId)) return;
          if (!row) {
            setStatus("missing");
            return;
          }
          const keep = held.get(projectId);
          const next: Held = {
            title: row.title,
            revision: row.revision,
            doc: row.content,
            history: keep?.history ?? emptyHistory(),
            rebased: false,
          };
          held.set(projectId, next);
          setState(next);
          setStatus("ready");
          if (!keep) trackEvent("highlight_project_opened", { preset: row.content.preset, clips: row.content.items.length });
        } catch (err) {
          Sentry.captureException(err, { tags: { feature: "highlights", step: "project_load" } });
          if (!cancelled && !held.has(projectId)) setStatus("error");
        }
      })();
    }
    return () => {
      cancelled = true;
      flush(projectId);
    };
  }, [projectId, flush, reloads]);

  const commit = useCallback(
    (change: (h: Held) => Held | null) => {
      const current = held.get(projectId);
      if (!current) return;
      const next = change(current);
      if (!next || next === current) return;
      held.set(projectId, next);
      dirty.add(projectId);
      setState(next);
      setSaveState("saving");
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        void save(projectId);
      }, SAVE_DELAY_MS);
    },
    [projectId, save],
  );

  /** An edit the user made: a step of the history. */
  const edit = useCallback(
    (label: string, change: (doc: HighlightProjectDoc) => HighlightProjectDoc) =>
      commit((h) => {
        const after = change(h.doc);
        if (after === h.doc) return null;
        return { ...h, doc: after, history: pushEdit(h.history, { label, before: h.doc, after }) };
      }),
    [commit],
  );

  /** A change the app made on its own: saved, not a step of the history. */
  const system = useCallback(
    (change: (doc: HighlightProjectDoc) => HighlightProjectDoc) =>
      commit((h) => {
        const after = change(h.doc);
        return after === h.doc ? null : { ...h, doc: after };
      }),
    [commit],
  );

  const step = useCallback(
    (direction: "undo" | "redo"): boolean => {
      const current = held.get(projectId);
      if (!current) return false;
      const taken = (direction === "undo" ? takeUndo : takeRedo)(current.history);
      if (!taken) return false;
      commit((h) => ({ ...h, history: taken.history, doc: direction === "undo" ? taken.edit.before : taken.edit.after }));
      toast(`${direction === "undo" ? "Undo" : "Redo"}: ${taken.edit.label}`, { id: UNDO_TOAST, duration: 2000 });
      trackEvent("highlight_undo", { direction });
      return true;
    },
    [projectId, commit],
  );

  // Once the games are read: the project's games found again after a merge, and every clip moved with its play
  // where the game's sync has been fixed since.
  useEffect(() => {
    if (!games || !state || state.rebased) return;
    const healed = healGames(state.doc, games.map((g) => ({ id: g.id, sourceGameId: g.sourceGameId })));
    const rebased = rebaseProject(healed.doc, gameMap(games));
    if (rebased.doc === state.doc) {
      const next = { ...state, rebased: true };
      held.set(projectId, next);
      setState(next);
      return;
    }
    commit((h) => ({ ...h, doc: rebased.doc, rebased: true }));
  }, [games, state, projectId, commit]);

  const rename = useCallback(
    async (title: string) => {
      const current = held.get(projectId);
      if (!current || !title.trim() || title.trim() === current.title) return;
      const next = { ...current, title: title.trim() };
      held.set(projectId, next);
      setState(next);
      try {
        await renameHighlightProject(projectId, title);
      } catch (err) {
        Sentry.captureException(err, { tags: { feature: "highlights", step: "rename" } });
        toast.error("Couldn't rename the highlight");
      }
    },
    [projectId],
  );

  return {
    status,
    saveState,
    title: state?.title ?? "",
    doc: state?.doc ?? null,
    /** The games' sync and merges are applied: the clips' times are right. */
    settled: !!state?.rebased,
    canUndo: (state?.history.past.length ?? 0) > 0,
    canRedo: (state?.history.future.length ?? 0) > 0,
    undoLabel: state?.history.past.at(-1)?.label ?? null,
    redoLabel: state?.history.future.at(-1)?.label ?? null,
    edit,
    system,
    undo: () => step("undo"),
    redo: () => step("redo"),
    rename,
    retrySave: () => void save(projectId),
  };
}
