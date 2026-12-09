"use client";

import { useState } from "react";
import { motion, useMotionTemplate, useMotionValue, useSpring } from "framer-motion";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { cn } from "@/lib/utils";
import type { JerseyColour } from "@scoutable/shared/lib/jersey-colour";

/** "Elisha Ninkingira" → ["Elisha", "Ninkingira"]; one word stays the family line. */
function splitName(name: string): [string, string] {
  const words = name.trim().split(/\s+/);
  if (words.length < 2) return ["", words[0] ?? ""];
  return [words[0], words.slice(1).join(" ")];
}

/** Smoothstep from clear to 94 % in eleven stops: no visible line where the scrim reaches its colour. */
const SCRIM = `linear-gradient(to bottom, ${Array.from({ length: 11 }, (_, i) => {
  const t = i / 10;
  const a = Math.round(t * t * (3 - 2 * t) * 94);
  return `color-mix(in srgb, var(--team-deep) ${a}%, transparent) ${t * 100}%`;
}).join(", ")})`;

/**
 * The player as a card: a light, physical object in both themes. The league
 * photo is a cut-out on white, so `multiply` lets the card's ground and the
 * big shirt number behind show through; a long, eased scrim in the team colour
 * (deepened a third toward black) carries the name. Enters once: the player rises, the number slides in. Under a pointer
 * (or a finger pressed on it) it tilts a few degrees and a sheen follows,
 * like Airbnb's passport card; at rest under reduced motion.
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

  // The tilt: two springs (X and Y apart, so a diagonal settles evenly) and a sheen at the pointer.
  const rotateX = useSpring(0, { stiffness: 220, damping: 22 });
  const rotateY = useSpring(0, { stiffness: 220, damping: 22 });
  const glareX = useMotionValue(50);
  const glareY = useMotionValue(30);
  const glare = useSpring(0, { stiffness: 200, damping: 30 });
  const sheen = useMotionTemplate`radial-gradient(circle at ${glareX}% ${glareY}%, rgba(255,255,255,0.55), rgba(255,255,255,0) 55%)`;
  function tilt(e: React.PointerEvent<HTMLElement>) {
    if (reduced) return;
    const r = e.currentTarget.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    rotateY.set(px * 9);
    rotateX.set(-py * 9);
    glareX.set((px + 0.5) * 100);
    glareY.set((py + 0.5) * 100);
    glare.set(1);
  }
  function settle() {
    rotateX.set(0);
    rotateY.set(0);
    glare.set(0);
  }

  return (
    <div className="[perspective:1000px]">
    <motion.section
      aria-label={name}
      onPointerMove={tilt}
      onPointerLeave={settle}
      onPointerCancel={settle}
      onPointerUp={(e) => e.pointerType !== "mouse" && settle()}
      className={cn(
        "relative isolate w-full overflow-hidden rounded-[22px] bg-white text-[#111] shadow-[0_1px_0_rgba(0,0,0,0.04),0_24px_48px_-28px_rgba(0,0,0,0.45)] ring-1 ring-black/5",
        showPhotoFrame ? "aspect-[4/5]" : "aspect-[5/4]",
        className,
      )}
      style={{ ["--team" as string]: colour.hex, ["--team-deep" as string]: `color-mix(in srgb, ${colour.hex} 68%, black)`, ["--team-ink" as string]: colour.ink, rotateX, rotateY, transformStyle: "preserve-3d" }}
    >
      {!reduced && (
        <motion.span
          aria-hidden
          className="pointer-events-none absolute inset-0 z-[3] mix-blend-soft-light"
          style={{ background: sheen, opacity: glare }}
        />
      )}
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
          className="absolute bottom-0 left-1/2 z-[1] w-[94%] max-w-none -translate-x-1/2 mix-blend-multiply"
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
          showPhotoFrame ? "h-[52%]" : "h-[46%]",
        )}
        // With a photo: a long, eased scrim in the team colour a third of the way to black over the lower half of the
        // portrait (a straight fade showed a line where it reached full colour, and a solid plate took the card over).
        // Without one: the same deepened colour as a plate.
        style={{ background: showPhotoFrame ? SCRIM : "var(--team-deep)", color: "var(--team-ink)" }}
      >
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
    </motion.section>
    </div>
  );
}
