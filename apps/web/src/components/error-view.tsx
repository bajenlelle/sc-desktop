"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusScreen } from "@/components/status-screen";
import { useCopy } from "@/lib/i18n";
import { PUBLIC_COPY } from "@/lib/i18n/messages/public";

/**
 * What an error boundary shows: the error is reported to Sentry, and the
 * person gets one way forward (try again) and a quiet second (reload). Shared
 * by the root boundary (the whole window, with the wordmark) and the signed-in
 * app's (`inApp`: inside the shell, so navigation stays and a glyph stands in
 * for the wordmark).
 */
export function ErrorView({
  error,
  reset,
  inApp,
  className,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  inApp?: boolean;
  className?: string;
}) {
  const t = useCopy(PUBLIC_COPY).error;

  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <StatusScreen
      className={className}
      icon={inApp ? <AlertTriangle /> : undefined}
      title={t.title}
      body={t.body}
      actions={
        <>
          <Button size="xl" onClick={reset}>
            {t.retry}
          </Button>
          <Button size="xl" variant="ghost" className="text-muted-foreground hover:text-foreground" onClick={() => window.location.reload()}>
            {t.reload}
          </Button>
        </>
      }
    />
  );
}
