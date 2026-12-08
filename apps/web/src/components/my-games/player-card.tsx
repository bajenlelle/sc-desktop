"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { cn } from "@/lib/utils";
import type { JerseyColour } from "@scoutable/shared/lib/jersey-colour";

/** "Elisha Ninkingira" → ["Elisha", "Ninkingira"]; one word stays the family line. */
function splitName(name: string): [string, string] {
  const words = name.trim().split(/\s+/);
  if (words.length < 2) return ["", words[0] ?? ""];
  return [words[0], words.slice(1).join(" ")];
}

/**
 * The player as a card: a light, physical object in both themes. The league
 * photo is a cut-out on white, so `multiply` lets the card's ground and the
 * big shirt number behind show through; the team-coloured plate carries the
 * name. Enters once: the player rises, the number slides in.
 */
export function PlayerCard({
  name,
  number,
  photoUrl,
  colour,
  teamName,
  leagueName,
  crestUrl,
  className,
}: {
  name: string;
  number: string | null;
  photoUrl: string | null;
  colour: JerseyColour;
  teamName: string | null;
  leagueName: string | null;
  crestUrl: string | null;
  className?: string;
}) {
  const reduced = useReducedMotionSafe();
  const [photoBroken, setPhotoBroken] = useState(false);
  const [first, family] = splitName(name);
  const meta = [teamName, leagueName, number ? `#${number}` : null].filter(Boolean).join(" · ");
  const showPhoto = photoUrl && !photoBroken;
  // No photo: a shorter card with the number as the picture, centred above the plate.
  const showPhotoFrame = !!showPhoto;

  return (
    <section
      aria-label={name}
      className={cn(
        "relative isolate w-full overflow-hidden rounded-[22px] bg-white text-[#111] shadow-[0_1px_0_rgba(0,0,0,0.04),0_24px_48px_-28px_rgba(0,0,0,0.45)] ring-1 ring-black/5",
        showPhotoFrame ? "aspect-[4/5]" : "aspect-[5/4]",
        className,
      )}
      style={{ ["--team" as string]: colour.hex, ["--team-ink" as string]: colour.ink }}
    >
      {number && (
        <motion.span
          aria-hidden
          initial={reduced ? false : { opacity: 0, x: 28 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ ...springs.gentle, delay: 0.05 }}
          className={cn(
            "pointer-events-none absolute z-0 font-[family-name:var(--font-display)] leading-none font-black tabular-nums [font-stretch:62%] transition-colors duration-500",
            showPhotoFrame
              ? "-top-[6%] -right-[3%] text-[clamp(200px,78vw,330px)]"
              : "inset-x-0 -top-[3%] text-center text-[clamp(120px,40vw,170px)]",
          )}
          style={{ color: `color-mix(in srgb, ${colour.hex} ${showPhotoFrame ? 16 : 22}%, white)` }}
        >
          {number}
        </motion.span>
      )}

      {showPhoto ? (
        <motion.img
          src={photoUrl}
          alt=""
          initial={reduced ? false : { opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={springs.gentle}
          onError={() => setPhotoBroken(true)}
          className="absolute bottom-[24%] left-1/2 z-[1] w-[94%] max-w-none -translate-x-1/2 mix-blend-multiply"
        />
      ) : (
        !number && (
          <span
            aria-hidden
            className="absolute inset-x-0 top-[18%] z-[1] text-center font-[family-name:var(--font-display)] text-[120px] leading-none font-black [font-stretch:62%]"
            style={{ color: `color-mix(in srgb, ${colour.hex} 22%, white)` }}
          >
            {(first[0] ?? "") + (family[0] ?? "")}
          </span>
        )
      )}

      <div
        className={cn(
          "absolute inset-x-0 bottom-0 z-[2] flex flex-col justify-end px-5 pb-5 transition-colors duration-500",
          showPhotoFrame ? "h-[34%]" : "h-[46%]",
        )}
        style={{ background: "var(--team)", color: "var(--team-ink)" }}
      >
        {/* Fades the photo into the plate; without a photo the plate starts clean. */}
        {showPhotoFrame && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 -top-16 h-16 transition-colors duration-500"
            style={{ background: "linear-gradient(to bottom, transparent, var(--team))" }}
          />
        )}
        <h2 className="relative font-[family-name:var(--font-display)] leading-[0.86] uppercase [font-stretch:68%]">
          {first && <span className="block text-[22px] font-medium tracking-[0.01em] opacity-85">{first}</span>}
          <span className="block text-[clamp(34px,11vw,48px)] font-extrabold tracking-[-0.01em] [overflow-wrap:anywhere]">{family}</span>
        </h2>
        {meta && (
          <p className="relative mt-2.5 flex items-center gap-2 text-[13px] opacity-90">
            {crestUrl && (
              // eslint-disable-next-line @next/next/no-img-element -- league crests from the feed's CDN
              <img src={crestUrl} alt="" className="size-5 shrink-0 rounded-full bg-white object-contain p-px" />
            )}
            <span className="truncate">{meta}</span>
          </p>
        )}
      </div>
    </section>
  );
}
