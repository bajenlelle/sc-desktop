import { useEffect, useRef, type SyntheticEvent } from "react";
import { BrowserRouter, Routes, Route, useNavigate, useLocation, useOutlet } from "react-router-dom";
import { getVersion } from "@tauri-apps/api/app";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { RotateCw, TriangleAlert } from "lucide-react";
import { Sentry } from "@/lib/sentry";
import { initAnalytics, trackEvent } from "@/lib/analytics";
import { isNewAccount } from "@scoutable/shared/lib/new-account";
import { ThemeProvider } from "@/components/theme-provider";
import { AuthProvider } from "@/lib/auth-context";
import { MyTeamProvider } from "@/lib/my-team";
import { PlayerAccessProvider } from "@/lib/player-access";
import { ProtectedRoute } from "@/components/protected-route";
import { RootLayout } from "@/components/root-layout";
import { StartPage } from "@/pages/start";
import { MatchesPage } from "@/pages/matches";
import { ReportsPage } from "@/pages/reports";
import { ReportPage } from "@/pages/report";
import { TeamsPage } from "@/pages/teams";
import { TeamPage } from "@/pages/team";
import { TeamFindPage } from "@/pages/team-find";
import { HighlightsPage } from "@/pages/highlights";
import { HighlightSequenceLabPage } from "@/pages/highlight-sequence-lab";
import { HighlightProjectPage } from "@/pages/highlight-project";
import { HIGHLIGHTS_PAGE } from "@/lib/release-flags";
import { GamePage } from "@/pages/game";
import { UploadPage } from "@/pages/upload";
import { PlaylistsPage } from "@/pages/playlists";
import { MyPlaylistsPage } from "@/pages/my-playlists";
import { SettingsPage } from "@/pages/settings";
import { MoveToClubPage } from "@/pages/move-to-club";
import { ProfilePage } from "@/pages/profile";
import { OrganizationPage } from "@/pages/organization";
import { HelpPage } from "@/pages/help";
import { LoginPage } from "@/pages/auth/login";
import { SignupPage } from "@/pages/auth/signup";
import { ForgotPasswordPage } from "@/pages/auth/forgot-password";
import { ResetPasswordPage } from "@/pages/auth/reset-password";
import { OnboardingPage } from "@/pages/onboarding";
import { getCurrent, onOpenUrl } from "@tauri-apps/plugin-deep-link";
import { createClient } from "@/lib/supabase/client";
import { UpdateChecker } from "@/components/UpdateChecker";
import { resumePendingScans } from "@/lib/video-cut-scan";
import { watchCutSearches } from "@/lib/library-summary-keep";
import { useAuth } from "@/lib/auth-context";
import { reportPendingUpdate } from "@/lib/updates";
import { MenuHandler } from "@/components/menu-handler";
import { UpgradeCelebration } from "@/components/upgrade-celebration";
import { Toaster } from "sonner";
import { ColorThemeProvider } from "@/components/color-theme-provider";
import { ThemeSync } from "@/components/theme-sync";
import { TooltipProvider } from "@/components/ui/tooltip";
import { WindowChromeEffects } from "@/lib/window-chrome";
import { WindowDragStrip } from "@/components/shell/window-drag-strip";
import { fadeVariants, springs } from "@/lib/motion";
import { AuthShell } from "@/components/auth/auth-frame";
import { StatusScreen } from "@/components/status-screen";
import { AutoHeight } from "@/components/ui/auto-height";
import { Button } from "@/components/ui/button";

/** Keeps a press or focus on a toast from reaching a modal sheet's "outside" handlers, which would close it. */
const keepToastInside = (e: SyntheticEvent) => e.stopPropagation();

function ThemedToaster() {
  // Token-driven unconditionally so toasts follow every color theme —
  // sonner's own light default ignores the active palette.
  // Toasts sit above sheets and dialogs (sonner's z-index), but a modal one
  // sets pointer-events: none on the body, which toasts inherit: they take it
  // back, so an Undo over the Add clips sheet can be pressed. The wrapper
  // stops the press there, after sonner's own handlers have run.
  return (
    <div className="contents" onPointerDown={keepToastInside} onFocus={keepToastInside}>
      <Toaster
        position="bottom-center"
        duration={4000}
        toastOptions={{
          style: {
            background: "var(--popover)",
            border: "none",
            boxShadow: "var(--shadow-menu)",
            borderRadius: "10px",
            color: "var(--foreground)",
            pointerEvents: "auto",
          },
        }}
      />
    </div>
  );
}

initAnalytics()

function PageTracker() {
  const location = useLocation()
  useEffect(() => {
    // `/` is no page: it sends the app on at once (pages/start.tsx), and the page it opens on is the view.
    if (location.pathname === '/') return
    trackEvent('page_viewed', { path: location.pathname })
  }, [location.pathname])
  return null
}

function DeepLinkHandler() {
  const navigate = useNavigate();
  // getCurrent() and the new-url event can both report the launch URL; a
  // session must be set from a link exactly once.
  const handledRef = useRef(new Set<string>());

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;

    function handle(urls: string[]) {
      const url = urls[0];
      if (!url || handledRef.current.has(url)) return;
      handledRef.current.add(url);

      // Parse hash fragment: scoutable://auth/callback#access_token=...&refresh_token=...&type=...
      const hashIndex = url.indexOf("#");
      if (hashIndex === -1) return;

      const params = new URLSearchParams(url.slice(hashIndex + 1));
      const access_token = params.get("access_token");
      const refresh_token = params.get("refresh_token");
      const type = params.get("type");

      if (!access_token || !refresh_token) return;

      const supabase = createClient();
      supabase.auth.setSession({ access_token, refresh_token }).then(({ data, error }) => {
        if (error) return;
        // An Apple or Google sign-in that made the account: no signup form fired `signed_up`.
        // (Email links arrive with type=signup, after the form already did.)
        if (type !== "signup" && type !== "recovery" && isNewAccount(data.user?.created_at)) {
          trackEvent("signed_up", { surface: "desktop", provider: data.user?.app_metadata?.provider ?? "unknown" });
        }
        if (type === "recovery") {
          navigate("/auth/reset-password");
        } else {
          navigate("/");
        }
      });
    }

    // The URL the app was launched with. The plugin emits `new-url` for it
    // during startup, before any page is listening, so a link clicked while
    // the app was closed only ever arrives through getCurrent(). (A link
    // clicked while it is running reaches the event below — on Windows via
    // the single-instance plugin in lib.rs.)
    getCurrent()
      .then((urls) => {
        if (!cancelled && urls) handle(urls);
      })
      .catch(() => {});

    onOpenUrl(handle).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [navigate]);

  return null;
}

/**
 * Signed-out screens. The app's mark stays put; moving between Sign in,
 * Create account and the password pages cross-fades the content below it
 * while the column springs to the new height. useOutlet keeps the leaving
 * page's own element during its fade.
 */
function AuthLayout() {
  const location = useLocation();
  const outlet = useOutlet();
  return (
    <>
      <WindowDragStrip />
      <AuthShell>
        <AutoHeight>
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div key={location.pathname} variants={fadeVariants} initial="hidden" animate="visible" exit="exit">
              {outlet}
            </motion.div>
          </AnimatePresence>
        </AutoHeight>
      </AuthShell>
    </>
  );
}

/** Searches for jumps in game videos that a quit cut short go on once someone is signed in (lib/video-cut-scan.ts). */
function CutScanResumer() {
  const { user } = useAuth();
  useEffect(() => {
    if (user) {
      resumePendingScans();
      watchCutSearches();
    }
  }, [user]);
  return null;
}

function CrashFallback() {
  return (
    <div className="h-screen">
      <WindowDragStrip />
      <StatusScreen
        icon={<TriangleAlert />}
        title="Something went wrong"
        body="The error has been reported. Reloading usually gets you back to where you were."
        actions={
          <Button onClick={() => window.location.reload()}>
            <RotateCw />
            Reload Scoutable
          </Button>
        }
      />
    </div>
  );
}

export default function App() {
  useEffect(() => {
    getVersion().then((v) => {
      trackEvent('app_started', { app_version: v })
      // If the last run started installing an update, this start says how it went.
      reportPendingUpdate(v)
    })
  }, [])

  return (
    <AuthProvider>
      <MyTeamProvider>
      <PlayerAccessProvider>
      <ThemeProvider>
        <ColorThemeProvider>
        {/* reducedMotion="user": transform and layout animations switch off
            under the OS setting while fades stay; springs are the default
            transition for everything that moves. */}
        <MotionConfig reducedMotion="user" transition={springs.standard}>
        <TooltipProvider>
        <WindowChromeEffects />
        <ThemeSync />
        <UpdateChecker />
        <CutScanResumer />
        <UpgradeCelebration />
        <ThemedToaster />
        <Sentry.ErrorBoundary fallback={<CrashFallback />}>
        <BrowserRouter>
          <DeepLinkHandler />
          <MenuHandler />
          <PageTracker />
          <Routes>
            <Route element={<AuthLayout />}>
              <Route path="/auth/login" element={<LoginPage />} />
              <Route path="/auth/signup" element={<SignupPage />} />
              <Route path="/auth/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/auth/reset-password" element={<ResetPasswordPage />} />
            </Route>
            <Route
              path="/onboarding"
              element={
                <ProtectedRoute>
                  <WindowDragStrip />
                  <OnboardingPage />
                </ProtectedRoute>
              }
            />
            <Route element={<RootLayout />}>
              <Route path="/" element={<ProtectedRoute><StartPage /></ProtectedRoute>} />
              <Route path="/reports" element={<ProtectedRoute><ReportsPage /></ProtectedRoute>} />
              <Route path="/reports/:playlistId" element={<ProtectedRoute><ReportPage /></ProtectedRoute>} />
              <Route path="/teams" element={<ProtectedRoute><TeamsPage /></ProtectedRoute>} />
              <Route path="/teams/find/:leagueTeamId" element={<ProtectedRoute><TeamFindPage /></ProtectedRoute>} />
              <Route path="/teams/:competitionId/:teamId" element={<ProtectedRoute><TeamPage /></ProtectedRoute>} />
              {HIGHLIGHTS_PAGE && <Route path="/highlights" element={<ProtectedRoute><HighlightsPage /></ProtectedRoute>} />}
              {HIGHLIGHTS_PAGE && <Route path="/highlights/sequence-lab" element={<ProtectedRoute><HighlightSequenceLabPage /></ProtectedRoute>} />}
              {HIGHLIGHTS_PAGE && <Route path="/highlights/:projectId" element={<ProtectedRoute><HighlightProjectPage /></ProtectedRoute>} />}
              <Route
                path="/matches"
                element={
                  <ProtectedRoute>
                    <MatchesPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/matches/:id"
                element={
                  <ProtectedRoute>
                    <GamePage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/upload"
                element={
                  <ProtectedRoute>
                    <UploadPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/playlists"
                element={
                  <ProtectedRoute>
                    <PlaylistsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/my-playlists"
                element={
                  <ProtectedRoute>
                    <MyPlaylistsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/settings"
                element={
                  <ProtectedRoute>
                    <SettingsPage />
                  </ProtectedRoute>
                }
              />
              <Route path="/settings/move-to-club" element={<ProtectedRoute><MoveToClubPage /></ProtectedRoute>} />
              <Route path="/profile" element={<ProtectedRoute><ProfilePage /></ProtectedRoute>} />
              <Route path="/organization" element={<ProtectedRoute><OrganizationPage /></ProtectedRoute>} />
              <Route path="/help" element={<ProtectedRoute><HelpPage /></ProtectedRoute>} />
              <Route path="/help/c/:category" element={<ProtectedRoute><HelpPage /></ProtectedRoute>} />
              <Route path="/help/:slug" element={<ProtectedRoute><HelpPage /></ProtectedRoute>} />
            </Route>
          </Routes>
        </BrowserRouter>
        </Sentry.ErrorBoundary>
        </TooltipProvider>
        </MotionConfig>
        </ColorThemeProvider>
      </ThemeProvider>
      </PlayerAccessProvider>
      </MyTeamProvider>
    </AuthProvider>
  );
}
