"use client";

import { StatusScreen } from "@/components/status-screen";
import { useCopy } from "@/lib/i18n";
import { PUBLIC_COPY } from "@/lib/i18n/messages/public";

/** Not found, expired or switched off: the page says which, and what to do. */
export function ReportUnavailable({ reason }: { reason: "not_found" | "expired" | "revoked" }) {
  const { title, body } = useCopy(PUBLIC_COPY).report.unavailable[reason];
  return <StatusScreen className="min-h-dvh" title={title} body={body} />;
}
