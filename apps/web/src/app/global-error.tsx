"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { StatusScreen } from "@/components/status-screen";
import { PUBLIC_COPY } from "@/lib/i18n/messages/public";
import { displayFont } from "@/lib/display-font";
import { LANG_COOKIE, pickLang, type Lang } from "@scoutable/shared/lib/lang";
import "./globals.css";

const noSubscribe = () => () => {};

/** The reader's language without the root layout's provider: their choice (cookie), else the browser's first language. */
function browserLang(): Lang {
  const chosen = document.cookie
    .split("; ")
    .find((c) => c.startsWith(`${LANG_COOKIE}=`))
    ?.slice(LANG_COOKIE.length + 1);
  const languages = navigator.languages?.length ? navigator.languages : [navigator.language];
  return pickLang(chosen, languages);
}

function prefersDark(): boolean {
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

/**
 * The last boundary: the root layout itself failed, so this page brings its
 * own html, styles and display face, and picks the language and theme from
 * the browser (there is no provider above it).
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const lang = useSyncExternalStore(noSubscribe, browserLang, () => "sv" as Lang);
  const dark = useSyncExternalStore(noSubscribe, prefersDark, () => false);
  const t = PUBLIC_COPY[lang];

  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang={lang} className={`${displayFont.variable}${dark ? " dark" : ""}`} suppressHydrationWarning>
      <body className="antialiased">
        <StatusScreen
          className="min-h-dvh"
          title={t.error.title}
          body={t.error.body}
          actions={
            <>
              <Button size="xl" onClick={reset}>
                {t.error.retry}
              </Button>
              <Button size="xl" variant="ghost" className="text-muted-foreground hover:text-foreground" asChild>
                {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a full load on purpose: the root layout is what failed */}
                <a href="/">{t.goHome}</a>
              </Button>
            </>
          }
        />
      </body>
    </html>
  );
}
