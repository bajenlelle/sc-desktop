/**
 * Deep-link target for invite links: scoutable://join/CODE (and later the
 * app.scoutable.se/join/CODE universal link). Mobile port of web's
 * /join/[code] page: preview → join → land in the feed.
 */
import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { getInvitePreview, joinByCode } from "@scoutable/shared/lib/profile-db";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth-context";
import { trackEvent } from "@/lib/analytics";
import { successHaptic } from "@/lib/haptics";
import { setPendingJoinCode } from "@/lib/pending-join";
import { useThemeColors } from "@/lib/theme-context";
import { useCopy } from "@/lib/i18n";
import { JOIN_COPY } from "@/lib/i18n/messages/join";
import { AuthStatus } from "@/components/auth/AuthFrame";
import { FocusedStep } from "@/components/auth/FocusedStep";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { ClubBadge } from "@/components/ClubBadge";
import { titleStyle } from "@/lib/fonts";

// A dead invite says why in the web's words. No renewal call to action for an
// expired licence (see the note in LicenseNotice.tsx): the player can't act on
// it anyway; their coach handles it on the web.

export default function JoinScreen() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const { user, loading, setActiveOrg, reloadProfile } = useAuth();
  const colors = useThemeColors();
  const t = useCopy(JOIN_COPY);
  const [error, setError] = useState<{ title: string; body: string } | null>(null);
  const [orgName, setOrgName] = useState<string | null>(null);
  const [orgLogoUrl, setOrgLogoUrl] = useState<string | null>(null);

  const normalized = typeof code === "string" ? code.toUpperCase() : "";

  useEffect(() => {
    if (loading || !user || !normalized) return;
    let cancelled = false;
    (async () => {
      try {
        const preview = await getInvitePreview(supabase, normalized).catch(() => null);
        if (cancelled) return;
        if (preview && !preview.valid) {
          setError(t.invalid[preview.reason ?? "not_found"] ?? t.invalid.not_found);
          return;
        }
        if (preview?.orgName) setOrgName(preview.orgName);
        if (preview?.orgLogoUrl) setOrgLogoUrl(preview.orgLogoUrl);
        const result = await joinByCode(supabase, normalized);
        if (cancelled) return;
        trackEvent("org_joined", { org_id: result.orgId });
        successHaptic();
        setActiveOrg(result.orgId);
        await reloadProfile();
        router.replace("/playlists");
      } catch (e) {
        if (!cancelled) setError({ title: t.couldntJoin, body: e instanceof Error && e.message ? e.message : t.failedBody });
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, user?.id, normalized]);

  if (!loading && !user) {
    // Resume the join right after sign-in (index gate consumes the stash).
    if (normalized) setPendingJoinCode(normalized);
    return <Redirect href="/sign-in" />;
  }

  if (error) {
    return (
      <FocusedStep
        action={
          <Button size="xl" onPress={() => router.replace("/playlists")}>
            {t.goPlaylists}
          </Button>
        }
      >
        <AuthStatus icon="error" title={error.title}>
          {error.body}
        </AuthStatus>
      </FocusedStep>
    );
  }

  // The club's name, large, while the join goes through.
  return (
    <View className="flex-1 justify-center gap-4 bg-background px-5">
      {orgName && orgLogoUrl ? <ClubBadge name={orgName} logoUrl={orgLogoUrl} size={64} /> : null}
      {orgName ? (
        <Text accessibilityRole="header" style={titleStyle(30)}>
          {orgName}
        </Text>
      ) : null}
      <View className="flex-row items-center gap-3">
        <ActivityIndicator color={colors.mutedForeground} />
        <Text className="text-muted-foreground">{orgName ? t.joiningClub(orgName) : t.checking}</Text>
      </View>
    </View>
  );
}
