"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { signOutAndLeave } from "@/lib/sign-out";
import { trackEvent } from "@/lib/analytics";
import { useCopy } from "@/lib/i18n";
import { PROFILE_COPY } from "@/lib/i18n/messages/profile";

type T = (typeof PROFILE_COPY)["sv"];

function mapDeleteAccountError(status: number, body: { error?: string; orgName?: string }, t: T): string {
  if (status === 401) return t.deleteSession;
  if (body.error === "last_admin") return t.deleteLastAdmin(body.orgName);
  return t.deleteFailed;
}

export function DeleteAccountDialog({
  email,
  trigger,
}: {
  email: string;
  trigger: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const t = useCopy(PROFILE_COPY);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    setConfirmText("");
    setError(null);
  }

  async function handleDelete() {
    setDeleting(true);
    setError(null);
    // Before the call, not after — a successful deletion tears the session
    // down and the event would never leave the page.
    trackEvent("account_delete_requested");
    let leaving = false;
    try {
      const res = await fetch("/api/delete-account", { method: "POST" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(mapDeleteAccountError(res.status, body, t));
        return;
      }
      // The server already revoked the user; the page goes now, and the
      // button stays busy until it has.
      leaving = true;
      await signOutAndLeave();
    } catch {
      setError(t.deleteOffline);
    } finally {
      if (!leaving) setDeleting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t.deleteTitle}</DialogTitle>
          <DialogDescription>
            {t.deleteBodyBefore}
            <span className="font-medium text-foreground">{email}</span>
            {t.deleteBodyAfter}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <label htmlFor="delete-confirm" className="text-callout text-muted-foreground">
            {t.typeBefore}
            <span className="font-semibold text-foreground">{t.confirmWord}</span>
            {t.typeAfter}
          </label>
          <Input
            id="delete-confirm"
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            placeholder={t.confirmWord}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        {error && (
          <p role="alert" className="text-callout text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => handleOpenChange(false)} disabled={deleting}>
            {t.cancel}
          </Button>
          <Button variant="destructive" onClick={handleDelete} disabled={deleting || confirmText !== t.confirmWord}>
            {deleting && <Loader2 className="animate-spin" />}
            {t.deleteAccount}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
