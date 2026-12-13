/**
 * The scouting reports that reached the signed-in person (their coach sent
 * them to them or their team), beside the playlists store: the Scouting
 * reports page, the card on top of My playlists, the sidebar's count and the
 * app badge all read this one list. A report's content is loaded when it is
 * opened and kept, so the reader and its clip player share one copy.
 *
 * Reading is recorded as it happens (the open, each clip watched), shown at
 * once and sent in the background: the coach's Seen by reads the same rows.
 * docs/scouting-reports.md, "On players' phones".
 *
 * For a club's coaches and admins it also holds their own live reports
 * (`sent`, the active space's, "By me" on the Reports tab), as the playlists
 * store holds Shared by me. Their own reading of those records nothing.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { sentReportsIn, type InboxReport, type SentReport } from "@scoutable/shared/lib/scouting-report-inbox";
import { listMyInboxReports, listMySentReports, recordReportRead } from "@scoutable/shared/lib/scouting-report-inbox-db";
import { getScoutingReport, type ScoutingReportPage } from "@scoutable/shared/lib/scouting-reports-db";
import { supabase } from "./supabase";
import { useAuth } from "./auth-context";
import { trackEvent } from "./analytics";

interface ReportsData {
  /** True until the first list has loaded. */
  loading: boolean;
  reports: InboxReport[];
  /** The caller's own live reports in the active space (coaches and admins; empty for players). */
  sent: SentReport[];
  /**
   * True once it is known which reports are the caller's own: at once for
   * players, after the first list of their own for staff. The reader records
   * an open only then, so an owner's open never counts.
   */
  ownKnown: boolean;
  /** Whether a report is one of the caller's own (in any space). */
  isOwn: (id: string) => boolean;
  refresh: () => Promise<void>;
  /** A report's page, loaded once and kept (null while it loads). */
  loadReport: (id: string, force?: boolean) => Promise<ScoutingReportPage>;
  pageFor: (id: string) => ScoutingReportPage | null;
  /** The clip files watched in a report, by clip key. */
  watchedFor: (id: string) => ReadonlySet<string>;
  markOpened: (id: string) => void;
  markWatched: (id: string, clipKey: string) => void;
}

const ReportsContext = createContext<ReportsData | null>(null);

const EMPTY: ReadonlySet<string> = new Set();

export function ReportsProvider({ children }: { children: ReactNode }) {
  const { user, activeOrgId, activeOrgRole } = useAuth();
  const userId = user?.id ?? null;
  const isStaff = activeOrgRole === "coach" || activeOrgRole === "admin";
  const [loading, setLoading] = useState(true);
  const [reports, setReports] = useState<InboxReport[]>([]);
  /** Every space's own reports; the active space's are shown. */
  const [allSent, setAllSent] = useState<SentReport[]>([]);
  const [sentLoaded, setSentLoaded] = useState(false);
  const ownIds = useRef<Set<string>>(new Set());
  const [pages, setPages] = useState<Map<string, ScoutingReportPage>>(new Map());
  /** Clips watched on this device since the list loaded, so a refetch in flight can't take a tick back. */
  const localWatched = useRef<Map<string, Set<string>>>(new Map());
  const localOpened = useRef<Set<string>>(new Set());
  const lastLoadedAt = useRef(0);

  const refresh = useCallback(async () => {
    if (!userId) return;
    lastLoadedAt.current = Date.now();
    const own = isStaff
      ? listMySentReports(supabase).then(
          (rows) => {
            ownIds.current = new Set(rows.map((r) => r.id));
            setAllSent(rows);
          },
          () => {
            // Keep what's shown; the next refresh tries again.
          },
        )
      : Promise.resolve();
    try {
      const rows = await listMyInboxReports(supabase);
      setReports(
        rows.map((r) => {
          const mine = localWatched.current.get(r.id);
          const watchedKeys = mine ? [...new Set([...r.watchedKeys, ...mine])] : r.watchedKeys;
          const openedAt = r.openedAt ?? (localOpened.current.has(r.id) ? new Date().toISOString() : null);
          return { ...r, watchedKeys, openedAt };
        }),
      );
    } catch {
      // Keep what's shown; the next refresh tries again.
    } finally {
      await own;
      if (isStaff) setSentLoaded(true);
      setLoading(false);
    }
  }, [userId, isStaff]);

  useEffect(() => {
    setReports([]);
    setAllSent([]);
    setSentLoaded(false);
    ownIds.current = new Set();
    setPages(new Map());
    localWatched.current = new Map();
    localOpened.current = new Set();
    setLoading(true);
    refresh();
  }, [refresh]);

  // Back to the foreground: what's listed may have changed (throttled like the playlists store).
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active" && Date.now() - lastLoadedAt.current > 30_000) refresh();
    });
    return () => sub.remove();
  }, [refresh]);

  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const loadReport = useCallback(async (id: string, force = false) => {
    if (!force) {
      const kept = pagesRef.current.get(id);
      if (kept) return kept;
    }
    const page = await getScoutingReport(supabase, id);
    setPages((prev) => new Map(prev).set(id, page));
    return page;
  }, []);

  const pageFor = useCallback((id: string) => pages.get(id) ?? null, [pages]);

  const watchedFor = useCallback(
    (id: string) => {
      const r = reports.find((x) => x.id === id);
      return r ? new Set(r.watchedKeys) : (localWatched.current.get(id) ?? EMPTY);
    },
    [reports],
  );

  const isOwn = useCallback((id: string) => ownIds.current.has(id), []);
  const sent = useMemo(() => (isStaff ? sentReportsIn(allSent, activeOrgId ?? null) : []), [isStaff, allSent, activeOrgId]);
  const ownKnown = !isStaff || sentLoaded;

  // A coach reading their own report isn't a reader: no open, no clips, nothing sent.
  const markOpened = useCallback((id: string) => {
    if (ownIds.current.has(id)) return;
    if (!localOpened.current.has(id)) {
      localOpened.current.add(id);
      trackEvent("scouting_report_read", {});
    }
    setReports((prev) => prev.map((r) => (r.id === id && !r.openedAt ? { ...r, openedAt: new Date().toISOString() } : r)));
    // A report that doesn't reach this person (an old link) says so; nothing to show for it.
    recordReportRead(supabase, id).catch(() => {});
  }, []);

  const markWatched = useCallback((id: string, clipKey: string) => {
    if (ownIds.current.has(id)) return;
    const mine = localWatched.current.get(id) ?? new Set<string>();
    if (mine.has(clipKey)) return;
    mine.add(clipKey);
    localWatched.current.set(id, mine);
    setReports((prev) =>
      prev.map((r) => (r.id === id && !r.watchedKeys.includes(clipKey) ? { ...r, watchedKeys: [...r.watchedKeys, clipKey] } : r)),
    );
    recordReportRead(supabase, id, clipKey).catch(() => {});
  }, []);

  const value = useMemo<ReportsData>(
    () => ({ loading, reports, sent, ownKnown, isOwn, refresh, loadReport, pageFor, watchedFor, markOpened, markWatched }),
    [loading, reports, sent, ownKnown, isOwn, refresh, loadReport, pageFor, watchedFor, markOpened, markWatched],
  );
  return <ReportsContext.Provider value={value}>{children}</ReportsContext.Provider>;
}

export function useReports(): ReportsData {
  const ctx = useContext(ReportsContext);
  if (!ctx) throw new Error("useReports outside ReportsProvider");
  return ctx;
}
