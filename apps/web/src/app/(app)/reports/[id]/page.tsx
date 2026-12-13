"use client";

/**
 * A scouting report read inside the app: the public page's document (/r),
 * with Play all, in the app's frame with a way back to Reports. Someone it
 * was sent to has their reading recorded as on the phones
 * (record_scouting_report_read): the open, once per visit, and each clip
 * watched, by clip key; their watched clips carry a check and Play all starts
 * at the first one not watched. The coach's own reading records nothing, and
 * neither counts as an open of the link (that is /r's ViewTracker).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { inboxReportName, reportProgress } from "@scoutable/shared/lib/scouting-report-inbox";
import { recordReportRead } from "@scoutable/shared/lib/scouting-report-inbox-db";
import { EmptyState } from "@/components/empty-state";
import { REPORT_MEDIA_BASE, useReportLists, useReportPage } from "@/components/report/use-reports";
import { BackButton } from "@/components/shell/back-button";
import { Page, PageContent } from "@/components/shell/page";
import { Toolbar } from "@/components/shell/toolbar";
import { useCopy } from "@/lib/i18n";
import { PUBLIC_COPY } from "@/lib/i18n/messages/public";
import { REPORTS_COPY } from "@/lib/i18n/messages/reports";
import { createClient } from "@/lib/supabase/client";
import { ReportDocument } from "@/app/r/[token]/report-document";
import { ReportReadingProvider, type ReportReading } from "@/app/r/[token]/report-reading";
import "@/app/r/[token]/report.css";

export default function ReportReaderPage() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const from = params.get("from");
  const t = useCopy(REPORTS_COPY);
  const doc = useCopy(PUBLIC_COPY).report;
  const page = useReportPage(id);
  // Whether the reader is someone it was sent to, and what they have watched.
  // Whether the caller is a recipient (reads are recorded): the inbox says. A failed inbox read shows the report
  // without recording; the coach opening their own (from Shared by me) never waits for it.
  const { inbox, failed: inboxFailed } = useReportLists(false);
  const entry = inbox?.find((r) => r.id === id) ?? null;
  const recipient = !!entry;

  // This visit's watched clips on top of what the list knew.
  const [local, setLocal] = useState<ReadonlySet<string>>(new Set());
  const watched = useMemo(() => new Set([...(entry?.watchedKeys ?? []), ...local]), [entry, local]);

  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (!recipient || !page?.valid || opened.current === id) return;
    opened.current = id;
    recordReportRead(createClient(), id).catch((e) => console.error("[reports] open not recorded:", e));
  }, [recipient, page, id]);

  const onWatched = useCallback(
    (clipKey: string) => {
      if (watched.has(clipKey)) return;
      setLocal((prev) => new Set(prev).add(clipKey));
      recordReportRead(createClient(), id, clipKey).catch((e) => console.error("[reports] watched clip not recorded:", e));
    },
    [id, watched],
  );
  const reading: ReportReading | null = useMemo(() => (recipient ? { watched, onWatched } : null), [recipient, watched, onWatched]);

  const back = <BackButton href={from === "with-me" ? "/reports?view=with-me" : "/reports"} label={t.back} />;

  if (page === undefined || (page?.valid && inbox === null && !inboxFailed && from !== "by-me")) {
    return (
      <Page width="medium">
        <Toolbar inline title="" leading={back} />
        <PageContent>
          <div className="flex h-64 items-center justify-center">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        </PageContent>
      </Page>
    );
  }

  if (!page?.valid) {
    return (
      <Page width="medium">
        <Toolbar inline title={t.title} leading={back} />
        <PageContent>
          <EmptyState ghost="rows" title={t.unavailableTitle} body={t.unavailableBody} />
        </PageContent>
      </Page>
    );
  }

  const { report } = page;
  const name = inboxReportName({ opponent: report.header.opponent, title: report.header.title || page.title });
  const progress = reportProgress(report, watched);
  const subtitle = recipient
    ? [t.from(entry?.senderName ?? t.yourCoach), progress.total > 0 ? t.ofWatched(progress.watched, progress.total) : null].filter(Boolean).join(" · ")
    : from === "by-me"
      ? t.yourReport
      : undefined;

  const body = <ReportDocument report={report} mediaBase={REPORT_MEDIA_BASE} t={doc} embedded printHref={`/r/${id}#print`} />;
  return (
    <Page width="medium">
      <Toolbar inline title={name} subtitle={subtitle} leading={back} />
      <PageContent>
        {reading ? <ReportReadingProvider value={reading}>{body}</ReportReadingProvider> : body}
        {recipient && <p className="mt-2 text-center text-footnote text-muted-foreground">{t.coachSees}</p>}
      </PageContent>
    </Page>
  );
}
