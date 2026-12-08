/**
 * One link to the mobile app, whatever opens it: a phone is sent straight
 * to its store (the user agent decides, on the server), a computer gets a
 * QR code on a phone to scan plus both stores. Public, so it works from an
 * email or a chat as well as from the join page.
 */
import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { APP_STORE_URL, GET_THE_APP_PATH, PLAY_STORE_URL, storeUrlFor } from "@scoutable/shared/lib/store-links";
import { AuthHeading, AuthShell } from "@/components/auth/auth-frame";
import { GET_THE_APP_COPY } from "@/lib/i18n/messages/profile";
import { getLang } from "@/lib/i18n/server";
import { StoreQr } from "./store-qr";

export async function generateMetadata(): Promise<Metadata> {
  const t = GET_THE_APP_COPY[await getLang()];
  return { title: t.metaTitle, description: t.metaDescription };
}

export default async function GetTheAppPage() {
  const store = storeUrlFor((await headers()).get("user-agent"));
  if (store) redirect(store);

  const t = GET_THE_APP_COPY[await getLang()];
  const origin = process.env.NEXT_PUBLIC_APP_URL ?? "https://app.scoutable.se";
  return (
    <AuthShell>
      <StoreQr url={`${origin}${GET_THE_APP_PATH}`} label={t.qrLabel} />
      <AuthHeading title={t.title} description={t.description} />
      {/* The stores' own badges (public/badges), as their guidelines ask.
          Google's has padding built in, so it is drawn taller to match. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <a href={APP_STORE_URL} className="inline-flex rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-selection">
          {/* eslint-disable-next-line @next/next/no-img-element -- official badge artwork, sized by attributes */}
          <img src="/badges/app-store.svg" alt={t.appStoreAlt} width={120} height={40} />
        </a>
        <a href={PLAY_STORE_URL} className="inline-flex rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-selection">
          {/* eslint-disable-next-line @next/next/no-img-element -- official badge artwork, sized by attributes */}
          <img src="/badges/google-play.png" alt={t.playStoreAlt} width={140} height={54} />
        </a>
      </div>
    </AuthShell>
  );
}
