"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import Link from "next/link";
import type { User } from "@supabase/supabase-js";
import { AuthHeading, AuthShell } from "@/components/auth/auth-frame";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { joinByCode } from "@/lib/profile-db";
import { trackEvent } from "@/lib/analytics";
import { clearPendingInvite } from "@/lib/pending-invite";
import { inviteDestination } from "@/lib/invite-preview";
import { useCopy } from "@/lib/i18n";
import { JOIN_COPY } from "@/lib/i18n/messages/join";
import { setStoredActiveOrg } from "@/components/auth-context";
import type { InvitePreview } from "@scoutable/shared/types/org";
import { GET_THE_APP_PATH } from "@scoutable/shared/lib/store-links";
import { toast } from "sonner";
import { SpaceAvatar } from "@/components/space-avatar";

async function signOutAndRedirect(redirectTo: string) {
  const supabase = createClient();
  // Local scope: switching accounts here shouldn't kick the user's other devices.
  await supabase.auth.signOut({ scope: "local" });
  window.location.href = redirectTo;
}

/**
 * The invite page's client half: the server page (./page.tsx) has already
 * looked the code up, for the link preview as much as for this; here the
 * signed-in user joins, or is sent to sign in or sign up first.
 */
/** The club as the picture: its crest (else its initials large on a dark tile), its name beside it, the team under it. */
function ClubBadge({ name, team, logoUrl }: { name: string; team?: string | null; logoUrl?: string | null }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  return (
    <div className="mb-7 flex items-center gap-4">
      {logoUrl ? (
        <SpaceAvatar name={name} personal={false} logoUrl={logoUrl} className="size-16 rounded-[18px]" />
      ) : (
      <span className="flex size-16 shrink-0 items-center justify-center rounded-[18px] bg-foreground font-[family-name:var(--font-display)] text-[26px] font-black text-background [font-stretch:75%]">
        {initials}
      </span>
      )}
      <span className="min-w-0">
        <span className="type-title block truncate text-[26px] text-foreground">
          {name}
        </span>
        {team && <span className="block truncate text-callout text-muted-foreground">{team}</span>}
      </span>
    </div>
  );
}

export default function JoinView({ code, preview }: { code: string; preview: InvitePreview }) {
  const t = useCopy(JOIN_COPY);
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  const [userEmail, setUserEmail] = useState<string | null | undefined>(undefined);
  const [userCreatedAt, setUserCreatedAt] = useState<string | null>(null);
  // The signed-in user, for forgetting the invite once this page settles it.
  const authUserRef = useRef<User | null>(null);
  const [mismatchConfirmed, setMismatchConfirmed] = useState(false);
  const [joining, setJoining] = useState(false);
  const [joinResult, setJoinResult] = useState<{
    type: "org" | "team" | "secondary_org";
    orgId: string;
    teamId?: string;
  } | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);

  useEffect(() => {
    trackEvent("invite_link_viewed", { valid: preview.valid, ...(preview.valid ? {} : { reason: preview.reason ?? "not_found" }) });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per page view
  }, []);

  useEffect(() => {
    createClient().auth.getUser().then(({ data: { user } }) => {
      authUserRef.current = user;
      setUserId(user?.id ?? null);
      setUserEmail(user?.email ?? null);
      setUserCreatedAt(user?.created_at ?? null);
    });
  }, []);

  const emailMismatch =
    !!preview.email &&
    userEmail !== null &&
    userEmail !== undefined &&
    preview.email.toLowerCase() !== userEmail.toLowerCase();

  // join_by_code binds emailed admin/coach invites to their address
  // (invite_email_mismatch), so for those a mismatch can't be accepted anyway.
  const mismatchBlocks =
    emailMismatch && (preview.role === "admin" || preview.role === "coach");

  const isNewAccount =
    !!userCreatedAt &&
    Date.now() - new Date(userCreatedAt).getTime() < 5 * 60 * 1000;
  // Players get the app pitch once they're in; coaches and admins go on to their work.
  const isPlayer = preview.role === "player";

  // Once this page has settled the invite, the account stops carrying it
  // (lib/pending-invite.ts). Every outcome counts: joined, already in,
  // invalid, or failed.
  const settle = () => {
    void clearPendingInvite(createClient(), authUserRef.current, code);
  };

  useEffect(() => {
    if (userId && (!preview.valid || preview.alreadyMember)) settle();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once the user is known
  }, [userId]);

  useEffect(() => {
    if (userId && preview.valid && !preview.alreadyMember && !joining && !joinResult && (!emailMismatch || mismatchConfirmed)) {
      setJoining(true);
      joinByCode(code)
        .then((result) => {
          setJoining(false);
          settle();
          trackEvent(result.type === "team" ? "team_joined" : "org_joined", { via: "link" });
          // Make the joined org the active space — otherwise the user lands
          // back in their personal space and never sees what they joined.
          // (This page is outside AuthProvider, so write the stored choice
          // directly; the reload / next mount picks it up.)
          setStoredActiveOrg(result.orgId);
          if ((result.type === "org" || result.type === "secondary_org") && !isPlayer) {
            toast.success(t.joinedToast(preview.orgName ?? t.fallbackClub));
            // Admins land where their setup work happens (teams, invites);
            // everyone else lands on the playlists they came for.
            window.location.href =
              preview.role === "admin" ? "/organization" : "/my-playlists";
          } else {
            setJoinResult(result);
          }
        })
        .catch((e) => {
          setJoining(false);
          settle();
          setJoinError((e as Error).message);
        });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- joins once per user, as before
  }, [userId, mismatchConfirmed]);

  if (userId === undefined || userEmail === undefined || joining) {
    return (
      <AuthShell>
        <div className="flex flex-col items-center gap-3 text-callout text-muted-foreground">
          <Loader2 className="size-5 animate-spin" />
          {joining && t.joining}
        </div>
      </AuthShell>
    );
  }

  if (joinError) {
    return (
      <AuthShell>
        <AuthHeading title={t.couldntJoin} description={joinError} />
        <Button asChild size="xl">
          <Link href="/">{t.goHome}</Link>
        </Button>
      </AuthShell>
    );
  }

  if (!preview.valid) {
    const copy = t.invalid[preview.reason ?? "not_found"];
    return (
      <AuthShell>
        {preview.orgName && <ClubBadge name={preview.orgName} team={preview.teamName} logoUrl={preview.orgLogoUrl} />}
        <AuthHeading title={copy.title} description={copy.body} />
        <Button asChild size="xl">
          <Link href="/">{t.goHome}</Link>
        </Button>
      </AuthShell>
    );
  }

  if (userId !== null && emailMismatch && !mismatchConfirmed) {
    return (
      <AuthShell>
        <AuthHeading
          title={t.otherAccountTitle}
          description={
            <>
              {t.otherAccountBody(preview.email ?? "", userEmail ?? "")}
              {mismatchBlocks && <> {t.staffOnlyAddress(preview.role)}</>}
            </>
          }
        />
        <div className="grid gap-1">
          {!mismatchBlocks && (
            <Button size="xl" onClick={() => setMismatchConfirmed(true)}>
              {t.acceptAs(userEmail ?? "")}
            </Button>
          )}
          <Button
            variant={mismatchBlocks ? "default" : "ghost"}
            size="xl"
            onClick={() => signOutAndRedirect(`/login?next=/join/${code}`)}
          >
            {t.otherAccount}
          </Button>
        </div>
      </AuthShell>
    );
  }

  if (joinResult || (userId !== null && preview.alreadyMember)) {
    const destination = inviteDestination(preview, t.fallbackClub);

    return (
      <AuthShell>
        {preview.orgName && <ClubBadge name={preview.orgName} team={preview.teamName} logoUrl={preview.orgLogoUrl} />}
        <AuthHeading
          title={preview.alreadyMember ? t.alreadyTitle : isNewAccount ? t.welcomeTitle : t.inTitle}
          description={
            preview.alreadyMember ? t.alreadyBody(destination) : `${t.inBody(destination)}${isPlayer ? ` ${t.playerApp}` : ""}`
          }
        />
        {isPlayer ? (
          <div className="grid gap-1">
            <Button asChild size="xl">
              <Link href="/my-playlists">{t.continueWeb}</Link>
            </Button>
            <Button asChild variant="ghost" size="xl">
              <Link href={GET_THE_APP_PATH} onClick={() => trackEvent("app_download_clicked", { surface: "join" })}>
                {t.getApp}
              </Link>
            </Button>
          </div>
        ) : (
          <div className="grid gap-1">
            <Button size="xl" onClick={() => { window.location.href = "/organization"; }}>
              {t.goClub}
            </Button>
            <Button asChild variant="ghost" size="xl">
              <Link href="/my-playlists">{t.goPlaylists}</Link>
            </Button>
          </div>
        )}
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <p className="mb-3 text-subheadline font-semibold text-muted-foreground">{t.invited}</p>
      {preview.orgName && <ClubBadge name={preview.orgName} team={preview.teamName} logoUrl={preview.orgLogoUrl} />}
      <AuthHeading title={t.joinAs(preview.role)} description={userId === null ? t.signInHint : undefined} />
      {userId === null && (
        <div className="grid gap-1">
          <Button asChild size="xl">
            <Link href={`/signup?next=/join/${code}`}>{t.createAccount}</Link>
          </Button>
          <Button asChild variant="ghost" size="xl">
            <Link href={`/login?next=/join/${code}`}>{t.signIn}</Link>
          </Button>
        </div>
      )}
    </AuthShell>
  );
}
