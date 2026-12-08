import Link from "next/link";
import { Button } from "@/components/ui/button";
import { StatusScreen } from "@/components/status-screen";
import { PUBLIC_COPY } from "@/lib/i18n/messages/public";
import { getLang } from "@/lib/i18n/server";

export default async function NotFound() {
  const t = PUBLIC_COPY[await getLang()];
  return (
    <StatusScreen
      className="min-h-dvh"
      title={t.notFound.title}
      body={t.notFound.body}
      actions={
        <Button asChild size="xl">
          <Link href="/">{t.goHome}</Link>
        </Button>
      }
    />
  );
}
