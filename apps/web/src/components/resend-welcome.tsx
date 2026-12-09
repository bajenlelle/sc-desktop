"use client";

import { useState } from "react";
import type * as React from "react";
import { Loader2, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { trackEvent } from "@/lib/analytics";
import { createClient } from "@/lib/supabase/client";

type Result = "sent" | "too_soon" | "disabled" | "error";

const RESULT_COPY: Record<Result, string> = {
  sent: "Sent. Check your inbox.",
  too_soon: "We just sent one. Try again in a few minutes.",
  disabled: "We couldn't send it right now. Try again later.",
  error: "We couldn't send it right now. Try again later.",
};

export interface ResendWelcomeCopy {
  body: React.ReactNode;
  button: string;
  results: Record<Result, string>;
}

/**
 * Phone variant of the get-started welcome: the download address to type on a computer, and a button that
 * emails the link now. The automatic welcome is held 3–4 minutes (20261122100000_welcome_hold_3_minutes), so the
 * page must not claim it has already gone out. `copy` replaces the English text (the players' screens pass
 * their own language).
 */
export function ResendWelcome({ copy, bare = false, buttonClassName }: { copy?: ResendWelcomeCopy; bare?: boolean; buttonClassName?: string } = {}) {
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  async function resend() {
    setPending(true);
    let next: Result;
    try {
      const { data, error } = await createClient().rpc("resend_welcome_email");
      next = error ? "error" : data === "sent" || data === "too_soon" || data === "disabled" ? data : "error";
    } catch {
      next = "error";
    }
    setResult(next);
    setPending(false);
    trackEvent("welcome_link_resent", { result: next });
  }

  return (
    <>
      {!bare && <p className="max-w-md text-sm text-muted-foreground">
        {copy ? copy.body : <>Scoutable runs on Mac and Windows. On your computer, go to{" "}
        <span className="select-all font-medium text-foreground">scoutable.se/download</span> and sign in with this
        account. We&apos;ll also email you the link.</>}
      </p>}
      <Button className={buttonClassName ?? "mt-2"} onClick={resend} disabled={pending}>
        {pending ? <Loader2 className="animate-spin" /> : <Mail />}
        {copy?.button ?? "Email me the link"}
      </Button>
      {result && (
        <p role="status" className={bare ? "text-callout opacity-90" : "text-callout text-muted-foreground"}>
          {(copy?.results ?? RESULT_COPY)[result]}
        </p>
      )}
    </>
  );
}
