"use client";

import type * as React from "react";
import { motion } from "framer-motion";
import type { LeagueTeam } from "@scoutable/shared/types/league-team";
import { TeamCrest } from "@/components/team-picker";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { cn } from "@/lib/utils";

/** The account's own photo, or its initials on a quiet fill. */
export function AccountAvatar({ src, initials, className, textClassName }: { src: string | null; initials: string; className: string; textClassName: string }) {
  return (
    <Avatar className={className}>
      {src && <AvatarImage src={src} alt="" className="object-cover" />}
      <AvatarFallback className={cn("bg-fill-2 font-semibold text-foreground", textClassName)}>{initials}</AvatarFallback>
    </Avatar>
  );
}

/**
 * Profile's header: a picture, the name large and one line under it.
 * The picture is the league's photo of the player when there is one
 * (`leaguePicture`); else the team's crest, large, with the account's photo
 * as a small badge on it ("Tränare · Fryshuset Basketbollklubb"); else, with
 * no crest, the account's photo alone. The photo, badge or not, changes it.
 */
export function ProfileIdentity({
  name,
  meta,
  metaCrest,
  leaguePicture,
  crestTeam,
  avatarSrc,
  initials,
  onChangePhoto,
  changePhotoLabel,
  editLabel,
}: {
  name: string;
  meta: (string | null | undefined)[];
  /** A small crest leading the line (the league player's team). */
  metaCrest?: Pick<LeagueTeam, "name" | "logoUrl"> | null;
  leaguePicture?: React.ReactNode;
  crestTeam?: Pick<LeagueTeam, "name" | "logoUrl"> | null;
  avatarSrc: string | null;
  initials: string;
  onChangePhoto: () => void;
  changePhotoLabel: string;
  editLabel: string;
}) {
  const reduced = useReducedMotionSafe();
  const line = meta.filter(Boolean).join(" · ");
  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={springs.gentle}
      className="flex items-center gap-4 pt-1"
    >
      {leaguePicture ? (
        leaguePicture
      ) : crestTeam ? (
        <div className="relative size-[84px] shrink-0">
          <TeamCrest team={crestTeam} size={84} />
          <button
            type="button"
            className="absolute -right-1 -bottom-1 rounded-full outline-none ring-2 ring-background transition-transform duration-150 before:absolute before:-inset-2 before:content-[''] active:scale-90 focus-visible:ring-selection"
            onClick={onChangePhoto}
            aria-label={changePhotoLabel}
          >
            <AccountAvatar src={avatarSrc} initials={initials} className="size-7 bg-background" textClassName="text-[10px]" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="group relative size-[84px] shrink-0 rounded-full outline-none transition-transform duration-150 active:scale-95 focus-visible:ring-2 focus-visible:ring-selection focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          onClick={onChangePhoto}
          aria-label={changePhotoLabel}
        >
          <AccountAvatar src={avatarSrc} initials={initials} className="size-[84px]" textClassName="text-2xl" />
          <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/0 text-callout font-medium text-white opacity-0 transition-[background-color,opacity] duration-150 group-hover:bg-black/30 group-hover:opacity-100">
            {editLabel}
          </span>
        </button>
      )}
      <div className="min-w-0">
        <h1 className="type-title text-[28px] text-foreground [overflow-wrap:anywhere]">{name}</h1>
        {line && (
          <p className="mt-1.5 flex items-center gap-1.5 text-callout text-muted-foreground">
            {metaCrest && <TeamCrest team={metaCrest} size={18} />}
            <span className="min-w-0">{line}</span>
          </p>
        )}
      </div>
    </motion.div>
  );
}
