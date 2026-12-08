"use client";

import { useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusScreen } from "@/components/status-screen";
import { useCopy } from "@/lib/i18n";
import { PUBLIC_COPY } from "@/lib/i18n/messages/public";

type State = "idle" | "working" | "done" | "error";

/** Asks first (link scanners open GET links), then says it's done or that the link doesn't work. */
export default function UnsubscribeView({ token }: { token: string }) {
  const copyAll = useCopy(PUBLIC_COPY);
  const t = copyAll.unsubscribe;
  const [state, setState] = useState<State>(token ? "idle" : "error");

  async function unsubscribe() {
    setState("working");
    try {
      const res = await fetch(`/api/unsubscribe?t=${encodeURIComponent(token)}`, { method: "POST" });
      setState(res.ok ? "done" : "error");
    } catch {
      setState("error");
    }
  }

  const { title, body } = state === "done" ? t.done : state === "error" ? t.failed : t.ask;
  const home = (
    <Button asChild size="xl" variant="ghost" className="text-muted-foreground hover:text-foreground">
      <Link href="/">{copyAll.goHome}</Link>
    </Button>
  );

  return (
    <StatusScreen
      className="min-h-dvh"
      title={title}
      body={body}
      actions={
        state === "idle" || state === "working" ? (
          <>
            <Button size="xl" onClick={unsubscribe} disabled={state === "working"}>
              {state === "working" && <Loader2 className="animate-spin" />}
              {state === "working" ? t.working : t.action}
            </Button>
            {home}
          </>
        ) : (
          home
        )
      }
    />
  );
}
