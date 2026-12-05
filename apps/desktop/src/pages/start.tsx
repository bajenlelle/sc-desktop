import { useEffect, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import { startPath } from "@scoutable/shared/lib/start-page";
import { trackEvent } from "@/lib/analytics";
import { useAuth } from "@/lib/auth-context";
import { gameTabsScope, useGameTabs } from "@/lib/game-tabs";
import { lastPageScope, readLastPage } from "@/lib/last-page";
import { hasOwnGameIn } from "@/lib/matches-db";
import { HIGHLIGHTS_PAGE } from "@/lib/release-flags";

/**
 * `/`, where the app opens: no page of its own. It sends the coach to the page
 * they were on last in this space when it is still there to open, else to
 * Playlists; a club player to My playlists; a player in their own space with a game of their own to Highlights
 * (`startPath`). Replaced, so Back
 * never returns here. Nothing is decided, and nothing drawn, until the user,
 * the space and the profile are known: a guess would flash the wrong page.
 */
export function StartPage() {
  const { user, profile, profileLoading, activeOrgId, activeOrgIsPersonal, activeOrgRole } = useAuth();
  const tabs = useGameTabs(gameTabsScope(user?.id, activeOrgId)).tabs;
  // A player's own space: whether it has a game of their own decides Highlights (asked once; a failed read is "no").
  const asksGames = HIGHLIGHTS_PAGE && activeOrgIsPersonal && profile?.declaredRole === "player";
  const [ownGame, setOwnGame] = useState<{ org: string; has: boolean } | null>(null);
  useEffect(() => {
    if (!asksGames || !activeOrgId) return;
    let live = true;
    hasOwnGameIn(activeOrgId)
      .then((has) => live && setOwnGame({ org: activeOrgId, has }))
      .catch(() => live && setOwnGame({ org: activeOrgId, has: false }));
    return () => {
      live = false;
    };
  }, [asksGames, activeOrgId]);
  const gamesKnown = !asksGames || ownGame?.org === activeOrgId;
  const known = !profileLoading && !!user && !!activeOrgId && gamesKnown;
  const start = known
    ? startPath({
        remembered: readLastPage(lastPageScope(user.id, activeOrgId)),
        openGameIds: tabs.map((t) => t.id),
        clubPlayer: !activeOrgIsPersonal && activeOrgRole === "player",
        personal: activeOrgIsPersonal,
        highlights: HIGHLIGHTS_PAGE,
        playerWithGame: asksGames && !!ownGame?.has,
      })
    : null;

  const tracked = useRef(false);
  useEffect(() => {
    if (!start || tracked.current) return;
    tracked.current = true;
    trackEvent("start_page_opened", { page: start.path, restored: start.restored });
  }, [start]);

  if (!start) return null;
  return <Navigate to={start.path} replace />;
}
