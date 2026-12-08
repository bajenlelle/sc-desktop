"use client";

import { useRef, useState } from "react";
import { usePathname } from "next/navigation";
import * as Sentry from "@sentry/nextjs";
import { ImagePlus, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { submitFeedbackReport } from "@scoutable/shared/lib/feedback";
import { createClient } from "@/lib/supabase/client";
import { useCopy } from "@/lib/i18n";
import { PROFILE_COPY } from "@/lib/i18n/messages/profile";

const MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024;

const APP_VERSION = process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "dev";

interface ReportProblemDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ReportProblemDialog({ open, onOpenChange }: ReportProblemDialogProps) {
  const pathname = usePathname();
  const [description, setDescription] = useState("");
  const [screenshot, setScreenshot] = useState<{ name: string; base64: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const t = useCopy(PROFILE_COPY);

  function handleFile(file: File | undefined) {
    if (!file) return setScreenshot(null);
    if (file.size > MAX_SCREENSHOT_BYTES) {
      toast.error(t.screenshotTooBig);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      setScreenshot({ name: file.name, base64: dataUrl.split(",")[1] ?? "" });
    };
    reader.readAsDataURL(file);
  }

  async function handleSubmit() {
    if (!description.trim() || submitting) return;
    setSubmitting(true);
    const result = await submitFeedbackReport(createClient(), {
      description: description.trim(),
      app: "web",
      appVersion: APP_VERSION,
      os: navigator.userAgent,
      route: pathname,
      sentryEventId: Sentry.lastEventId(),
      screenshotBase64: screenshot?.base64,
    });
    setSubmitting(false);
    if (result.ok) {
      toast.success(t.feedbackThanks);
      setDescription("");
      setScreenshot(null);
      onOpenChange(false);
    } else {
      toast.error(
        result.error === "too_many_reports"
          ? t.feedbackTooMany
          : t.feedbackFailed,
      );
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.feedbackTitle}</DialogTitle>
          <DialogDescription>
            {t.feedbackBody}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="report-description">{t.feedbackLabel}</Label>
            <Textarea
              id="report-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={5}
              maxLength={4000}
              placeholder={t.feedbackPlaceholder}
            />
          </div>
          <div className="flex items-center gap-3">
            {/* The real file input stays hidden behind a regular button. */}
            <input
              ref={fileRef}
              id="report-screenshot"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              tabIndex={-1}
              onChange={(e) => handleFile(e.target.files?.[0])}
            />
            <Button type="button" variant="ghost" size="sm" onClick={() => fileRef.current?.click()}>
              <ImagePlus />
              {screenshot ? t.changeScreenshot : t.attachScreenshot}
            </Button>
            {screenshot ? (
              <span className="flex min-w-0 items-center gap-1 rounded-full bg-fill-2 py-0.5 pr-1 pl-2.5 text-callout">
                <span className="truncate">{screenshot.name}</span>
                <button
                  type="button"
                  aria-label={t.removeScreenshot}
                  onClick={() => {
                    setScreenshot(null);
                    if (fileRef.current) fileRef.current.value = "";
                  }}
                  className="flex size-4 items-center justify-center rounded-full opacity-70 hover:bg-fill-3 hover:opacity-100"
                >
                  <X className="size-3" />
                </button>
              </span>
            ) : (
              <span className="text-callout text-muted-foreground">{t.screenshotOptional}</span>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={submitting}>
            {t.cancel}
          </Button>
          <Button onClick={handleSubmit} disabled={!description.trim() || submitting}>
            {submitting && <Loader2 className="animate-spin" />}
            {t.sendFeedbackButton}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
