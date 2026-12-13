"use client";

/**
 * The Reports page's data: the reports that reached the signed-in person
 * (get_my_scouting_reports) and, for staff, their own live ones
 * (get_my_sent_scouting_reports), and each report's published page, read once
 * per visit through the same anonymous door as /r (get_scouting_report). A
 * row reads its report's page for its faces and its poster, so the reader
 * opens at once afterwards. Reading the page records nothing: a recipient's
 * open and watched clips are recorded by the reader (recordReportRead).
 */
import { useCallback, useEffect, useState } from "react";
import { getScoutingReport, type ScoutingReportPage } from "@scoutable/shared/lib/scouting-reports-db";
import { listMyInboxReports, listMySentReports } from "@scoutable/shared/lib/scouting-report-inbox-db";
import type { InboxReport, SentReport } from "@scoutable/shared/lib/scouting-report-inbox";
import { MEDIA_BASE as SHARED_MEDIA_BASE, playerPhotoUrl } from "@scoutable/shared/lib/player-photos";
import type { ReportSection } from "@scoutable/shared/lib/scouting-report";
import { createClient } from "@/lib/supabase/client";

/** The public media bucket, where clips, posters and portraits live. */
export const REPORT_MEDIA_BASE = process.env.NEXT_PUBLIC_R2_PUBLIC_URL ?? SHARED_MEDIA_BASE;

export interface ReportLists {
  inbox: InboxReport[] | null;
  sent: SentReport[] | null;
  failed: boolean;
  retry: () => void;
  /** Shows a clip watched or the open at once, before the next read. */
  patchInbox: (id: string, patch: (r: InboxReport) => InboxReport) => void;
}

/** The reports that reached the caller, and (for staff) their own. */
export function useReportLists(staff: boolean): ReportLists {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ key: string; inbox: InboxReport[] | null; sent: SentReport[] | null; failed: boolean } | null>(null);
  const key = `${staff ? "staff" : "player"}#${attempt}`;

  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();
    // Each list on its own: a failed Shared by me (say, the function not on this database yet) leaves it empty
    // and Shared with me as it is; a failed inbox is the page's failed state, with Try again.
    void Promise.allSettled([listMyInboxReports(supabase), staff ? listMySentReports(supabase) : Promise.resolve([] as SentReport[])]).then(
      ([inbox, sent]) => {
        if (inbox.status === "rejected") console.error("[reports] load failed:", inbox.reason);
        if (sent.status === "rejected") console.error("[reports] your reports didn't load:", sent.reason);
        if (cancelled) return;
        setState({
          key,
          inbox: inbox.status === "fulfilled" ? inbox.value : null,
          sent: sent.status === "fulfilled" ? sent.value : [],
          failed: inbox.status === "rejected",
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key, staff]);

  const settled = state?.key === key ? state : null;
  const retry = useCallback(() => setAttempt((a) => a + 1), []);
  const patchInbox = useCallback((id: string, patch: (r: InboxReport) => InboxReport) => {
    setState((s) => (s?.inbox ? { ...s, inbox: s.inbox.map((r) => (r.id === id ? patch(r) : r)) } : s));
  }, []);
  return { inbox: settled?.inbox ?? null, sent: settled?.sent ?? null, failed: settled?.failed ?? false, retry, patchInbox };
}

const pages = new Map<string, Promise<ScoutingReportPage>>();

/** A report's published page, read once per visit (a failed read is tried again next time). */
export function loadReportPage(id: string): Promise<ScoutingReportPage> {
  let p = pages.get(id);
  if (!p) {
    p = getScoutingReport(createClient(), id);
    pages.set(id, p);
    p.catch(() => pages.delete(id));
  }
  return p;
}

/** The page of a report, once read; undefined while it loads, null when it couldn't be read. */
export function useReportPage(id: string | null, enabled = true): ScoutingReportPage | null | undefined {
  const [result, setResult] = useState<{ id: string; page: ScoutingReportPage | null } | null>(null);
  useEffect(() => {
    if (!id || !enabled) return;
    let cancelled = false;
    loadReportPage(id)
      .then((page) => {
        if (!cancelled) setResult({ id, page });
      })
      .catch(() => {
        if (!cancelled) setResult({ id, page: null });
      });
    return () => {
      cancelled = true;
    };
  }, [id, enabled]);
  return result && result.id === id ? result.page : undefined;
}

export interface ReportFace {
  name: string;
  photoUrl: string | null;
  /** The shirt number as published (the coach's own when set). */
  number: string | null;
}

/** The players a report is about, in page order, with their league portraits. */
export function sectionFaces(sections: readonly ReportSection[], max = 3): ReportFace[] {
  return sections
    .filter((s) => s.player)
    .slice(0, max)
    .map((s) => ({ name: s.player!.name, photoUrl: playerPhotoUrl(REPORT_MEDIA_BASE, s.player!.photoKey, "S1"), number: s.player!.number }));
}

/** The report's first clip's poster frame: a real picture of the opponent playing. */
export function reportPoster(sections: readonly ReportSection[]): string | null {
  for (const s of sections) {
    for (const b of s.blocks) {
      if (b.kind === "clip" && b.posterKey) return `${REPORT_MEDIA_BASE.replace(/\/+$/, "")}/${b.posterKey.split("/").map(encodeURIComponent).join("/")}`;
    }
  }
  return null;
}
