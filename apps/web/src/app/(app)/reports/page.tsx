"use client";

/**
 * Scouting reports on the web: the reports a coach sent about the teams
 * ahead, and for staff their own (docs/scouting-reports.md, "On players'
 * phones"; the phones' Reports tab is the model). Staff switch between Shared
 * by me (their live reports in the active space, with how many of those it
 * reaches have opened it) and Shared with me, as on My playlists; players see
 * what reached them. Each list leads with the next game's report as its hero,
 * then Upcoming and Earlier. A row opens the report in the app's reader
 * (/reports/[id]).
 */
import { useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import {
  groupInbox,
  groupSent,
  inboxProgress,
  inboxReportName,
  sentReach,
  sentReportsIn,
  type InboxReport,
  type SentReport,
} from "@scoutable/shared/lib/scouting-report-inbox";
import { useAuth } from "@/components/auth-context";
import { EmptyState } from "@/components/empty-state";
import { ReportGroup, ReportHero, gameWhen, shortDate, upcomingGameWhen, type ReportListItem } from "@/components/report/report-list";
import { useReportLists } from "@/components/report/use-reports";
import { Page, PageContent } from "@/components/shell/page";
import { Toolbar } from "@/components/shell/toolbar";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useCopy, useLang } from "@/lib/i18n";
import { REPORTS_COPY, type ReportsCopy } from "@/lib/i18n/messages/reports";

type View = "by-me" | "with-me";
type Lang = "sv" | "en";

/** "Coach L · I morgon 15:00", "Coach L · 5 av 16 sedda", "Coach L · 16 klipp" (unread), "Coach L · 23 nov". */
function inboxMeta(r: InboxReport, t: ReportsCopy, lang: Lang, now: number): string {
  const who = r.senderName ?? t.yourCoach;
  const { watched, total } = inboxProgress(r);
  const game = upcomingGameWhen(r.game?.at, t, lang, now);
  if (game) return `${who} · ${game}`;
  if (watched > 0 && watched < total) return `${who} · ${t.ofWatched(watched, total)}`;
  if (watched > 0 && watched >= total) return `${who} · ${t.allWatched(total)}`;
  if (!r.openedAt && total > 0) return `${who} · ${t.clips(total)}`;
  return `${who} · ${shortDate(r.game?.at ?? r.sentAt, lang)}`;
}

/** "I morgon 15:00 · Sedd av 7 av 12", "23 nov · 16 klipp". */
function sentMeta(r: SentReport, t: ReportsCopy, lang: Lang, now: number): string {
  const when = upcomingGameWhen(r.game?.at, t, lang, now) ?? shortDate(r.game?.at ?? r.sharedAt, lang);
  const reach = sentReach(r);
  return [when, reach ? t.seenBy(reach.seen, reach.total) : t.clips(r.clips)].filter(Boolean).join(" · ");
}

function hasGame(r: { game: { at: string } | null }): boolean {
  return !!r.game && !Number.isNaN(Date.parse(r.game.at));
}

export default function ReportsPage() {
  const t = useCopy(REPORTS_COPY);
  const { lang } = useLang();
  const { isPlayerOnly, activeOrg, activeOrgRole, activeOrgIsPersonal, profile } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const staff =
    !isPlayerOnly && (activeOrgRole === "coach" || activeOrgRole === "admin") && !(activeOrgIsPersonal && profile?.declaredRole === "player");
  const view: View = staff && params.get("view") !== "with-me" ? "by-me" : "with-me";
  const { inbox, sent, failed, retry } = useReportLists(staff);
  const orgId = activeOrg?.orgId ?? null;
  // Stable for the visit: what is "upcoming" doesn't shift while the page is open.
  const [now] = useState(Date.now);

  const list = useMemo(() => {
    if (view === "by-me") {
      if (!sent) return null;
      const mine = sentReportsIn(sent, orgId);
      const { upcoming, earlier } = groupSent(mine, now);
      const item = (r: SentReport): ReportListItem => ({
        id: r.id,
        name: r.opponent?.trim() || r.title.trim() || t.scoutingReport,
        meta: sentMeta(r, t, lang, now),
        href: `/reports/${r.id}?from=by-me`,
      });
      const hero = upcoming.find(hasGame) ?? null;
      return {
        total: mine.length,
        hero: hero ? { item: item(hero), when: gameWhen(hero.game?.at, t, lang, now) } : null,
        upcoming: upcoming.filter((r) => r !== hero).map(item),
        earlier: earlier.map(item),
      };
    }
    if (!inbox) return null;
    const { upcoming, earlier } = groupInbox(inbox, now);
    const item = (r: InboxReport): ReportListItem => ({
      id: r.id,
      name: inboxReportName(r),
      meta: inboxMeta(r, t, lang, now),
      href: staff ? `/reports/${r.id}?from=with-me` : `/reports/${r.id}`,
      isNew: !r.openedAt,
      progress: inboxProgress(r),
    });
    const hero = upcoming.find(hasGame) ?? null;
    const heroItem = hero ? item(hero) : null;
    return {
      total: inbox.length,
      hero:
        hero && heroItem
          ? {
              item: { ...heroItem, meta: [hero.senderName ?? t.yourCoach, inboxProgress(hero).watched > 0 ? t.ofWatched(inboxProgress(hero).watched, hero.clips) : t.clips(hero.clips)].join(" · ") },
              when: gameWhen(hero.game?.at, t, lang, now),
              started: inboxProgress(hero).watched > 0,
            }
          : null,
      upcoming: upcoming.filter((r) => r !== hero).map(item),
      earlier: earlier.map(item),
    };
  }, [view, sent, inbox, orgId, now, t, lang, staff]);

  const setView = (v: View) => router.replace(v === "with-me" ? "/reports?view=with-me" : "/reports", { scroll: false });

  return (
    <Page width="medium">
      <Toolbar
        title={t.title}
        principal={
          staff ? (
            <SegmentedControl
              aria-label={t.title}
              value={view}
              onValueChange={setView}
              options={[
                { value: "by-me", label: t.sharedByMe },
                { value: "with-me", label: t.sharedWithMe },
              ]}
            />
          ) : undefined
        }
      />
      <PageContent>
        {failed ? (
          <EmptyState
            ghost="rows"
            title={t.failedTitle}
            body={t.failedBody}
            action={
              <Button variant="secondary" onClick={retry}>
                {t.retry}
              </Button>
            }
          />
        ) : !list ? (
          <div className="flex h-64 items-center justify-center">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        ) : list.total === 0 ? (
          <EmptyState
            ghost="rows"
            title={view === "by-me" ? t.emptySentTitle : t.emptyInboxTitle}
            body={view === "by-me" ? t.emptySentBody : t.emptyInboxBody}
          />
        ) : (
          <div className="flex flex-col gap-9">
            {list.hero && (
              <ReportHero
                key={`${view}-${list.hero.item.id}`}
                item={list.hero.item}
                kicker={[t.nextGame, list.hero.when].filter(Boolean).join(" · ")}
                action={view === "by-me" ? t.open : "started" in list.hero && list.hero.started ? t.resume : t.read}
              />
            )}
            <ReportGroup title={t.upcoming} items={list.upcoming} newLabel={t.newA11y} />
            <ReportGroup title={t.earlier} items={list.earlier} newLabel={t.newA11y} />
          </div>
        )}
      </PageContent>
    </Page>
  );
}
