"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FocusedStep, StepTextAction } from "@/components/ui/focused-step";
import { AuthError } from "@/components/auth/auth-frame";
import { joinByCode } from "@/lib/profile-db";
import { trackEvent } from "@/lib/analytics";
import { signOutAndLeave } from "@/lib/sign-out";
import { useAuth } from "@/components/auth-context";
import { useCopy } from "@/lib/i18n";
import { JOIN_COPY } from "@/lib/i18n/messages/join";

/** "ABC123", or the code out of a pasted join link. */
function extractCode(input: string): string {
  const trimmed = input.trim();
  const match = trimmed.match(/\/join\/([A-Za-z0-9]{4,10})(?:\?|#|\/|$)/);
  if (match) return match[1].toUpperCase();
  return trimmed.toUpperCase();
}

/**
 * Joining a team with a code: one question on the whole screen. The field
 * takes the code from the coach or the whole link; Enter joins. Without a
 * space this is the only page there is (proxy.ts sends every route here), so
 * it carries its own way out.
 */
export default function OnboardingPage() {
  const router = useRouter();
  const t = useCopy(JOIN_COPY);
  const { reloadProfile, setActiveOrg, myOrgs } = useAuth();
  const hasSpace = myOrgs.length > 0;
  const [input, setInput] = useState("");
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleJoin() {
    const code = extractCode(input);
    if (!code) return;
    setJoining(true);
    setError(null);
    try {
      const res = await joinByCode(code);
      trackEvent(res.type === "team" ? "team_joined" : "org_joined", { via: "code" });
      toast.success(t.inTitle);
      // Activate the joined space BEFORE reloading: resolveActiveOrg
      // validates the stored id against the fresh org list, so the new org
      // sticks and /my-playlists doesn't bounce back to /get-started.
      setActiveOrg(res.orgId);
      await reloadProfile();
      router.push("/my-playlists");
    } catch (e) {
      setError((e as Error).message);
      setJoining(false);
    }
  }

  return (
    <FocusedStep
      onBack={hasSpace ? () => router.back() : undefined}
      backLabel={t.back}
      title={t.codeTitle}
      subtitle={t.codeSubtitle}
      action={
        <Button size="xl" onClick={handleJoin} disabled={joining || !input.trim()}>
          {joining && <Loader2 className="animate-spin" />}
          {t.join}
        </Button>
      }
      secondary={!hasSpace ? <StepTextAction onClick={() => void signOutAndLeave()}>{t.signOut}</StepTextAction> : undefined}
    >
      <label className="grid gap-2">
        <span className="text-subheadline font-semibold text-muted-foreground">{t.codeLabel}</span>
        <input
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => e.key === "Enter" && handleJoin()}
          autoFocus
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          placeholder={t.codePlaceholder}
          className="h-16 w-full rounded-[14px] bg-fill-1 px-4 font-[family-name:var(--font-display)] text-[30px] font-bold tracking-[0.12em] text-foreground uppercase ring-1 ring-separator outline-none placeholder:text-muted-foreground/50 focus-visible:ring-2 focus-visible:ring-selection [font-stretch:80%]"
        />
      </label>
      <div className="pt-2">
        <AuthError message={error} />
      </div>
    </FocusedStep>
  );
}
