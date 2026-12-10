/**
 * A space switch leaves a game's or a team's page for the new space's Games or
 * Teams (`pageAfterSpaceSwitch` in @scoutable/shared/lib/start-page): the game
 * is the space left's, and so is the team as an open team, so neither stays on
 * screen under the new space's sidebar. Every other page stays and shows the
 * new space's own. The page is replaced, so Back doesn't return to it.
 */
import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { pageAfterSpaceSwitch } from "@scoutable/shared/lib/start-page";
import { useAuth } from "@/lib/auth-context";

/** Mounted once, in RootLayout. Only a switch from one space to another counts: not the space first known at launch, nor signing out. */
export function useLeavePageOnSpaceSwitch(): void {
  const { activeOrgId } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const was = useRef(activeOrgId);
  useEffect(() => {
    const before = was.current;
    was.current = activeOrgId;
    if (!before || !activeOrgId || before === activeOrgId) return;
    const to = pageAfterSpaceSwitch(pathname);
    if (to) navigate(to, { replace: true });
    // Only the switch moves the page; the path is read as it stands then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeOrgId]);
}
