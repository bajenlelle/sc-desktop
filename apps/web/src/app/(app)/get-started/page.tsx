import { GetStartedWelcome } from "@/components/get-started-welcome";
import { PlayerHomeRedirect } from "@/components/my-games/player-home-redirect";
import { Page, PageContent } from "@/components/shell/page";
import { Toolbar } from "@/components/shell/toolbar";
import { getLang } from "@/lib/i18n/server";
import { COACH_COPY } from "@/lib/i18n/messages/coach";

/**
 * Landing page for signed-in coaches whose only space is their personal org,
 * mainly fresh self-signups. The scouting workflow (import, clip, share)
 * lives in the desktop app, so this page leads with the coach's team, then a
 * checklist read from their own data, with the download as its first step.
 * Players are sent on to "Your games"; the role question lives in the first run.
 */
export default async function GetStartedPage() {
  const t = COACH_COPY[await getLang()];
  return (
    <Page width="narrow">
      <PlayerHomeRedirect />
      <Toolbar title={t.getStarted} />
      <PageContent>
        <GetStartedWelcome />
      </PageContent>
    </Page>
  );
}
