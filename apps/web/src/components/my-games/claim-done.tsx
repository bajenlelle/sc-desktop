"use client";

import { motion } from "framer-motion";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { useTeamColour } from "@/components/my-games/use-team-colour";
import type { PlayerCopy } from "@/lib/player-copy";

/**
 * The first run's last screen (Strava's "Done"): the player's league photo
 * full bleed, their first name, one line on what comes next and one button.
 * Shown once, right after they claim themself.
 */
export function ClaimDone({
  t,
  name,
  photoUrl,
  onContinue,
}: {
  t: PlayerCopy;
  name: string;
  photoUrl: string | null;
  onContinue: () => void;
}) {
  const reduced = useReducedMotionSafe();
  const first = name.split(/\s+/)[0] ?? name;
  // The photo is a cut-out on white: multiplied over a light tint of the jersey colour (as on the card), so a black kit still shows.
  const colour = useTeamColour(photoUrl);
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      className="dark fixed inset-0 z-50 flex flex-col overflow-hidden bg-black text-white"
    >
      <span className="absolute inset-x-0 top-0 h-[78%] transition-colors duration-500" style={{ background: `color-mix(in srgb, ${colour.hex} 22%, white)` }} aria-hidden />
      {photoUrl && (
        <motion.img
          src={photoUrl}
          alt=""
          initial={reduced ? false : { scale: 1.06 }}
          animate={{ scale: 1 }}
          transition={{ ...springs.gentle, duration: 1.2 }}
          className="absolute inset-x-0 top-0 h-[78%] w-full object-cover object-top mix-blend-multiply"
        />
      )}
      <span className="absolute inset-0 bg-gradient-to-t from-black via-black/70 via-35% to-transparent" aria-hidden />
      <motion.div
        initial={reduced ? { opacity: 0 } : { opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ ...springs.gentle, delay: reduced ? 0 : 0.15 }}
        className="relative mx-auto mt-auto flex w-full max-w-lg flex-col px-5 pb-[calc(var(--safe-bottom)+1.25rem)]"
      >
        <h1 className="type-hero text-[clamp(52px,15vw,76px)] uppercase [overflow-wrap:anywhere]">{t.doneTitle(first)}</h1>
        <p className="mt-3 text-[17px] leading-snug text-white/75">{t.doneBody}</p>
        <button
          type="button"
          onClick={onContinue}
          autoFocus
          className="mt-7 h-[50px] w-full rounded-[12px] bg-white text-[16px] font-semibold text-black outline-none transition-transform duration-100 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
        >
          {t.doneAction}
        </button>
      </motion.div>
    </motion.div>
  );
}
