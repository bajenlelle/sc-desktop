"use client";

import { useEffect, useState } from "react";
import { jerseyColour, type JerseyColour } from "@scoutable/shared/lib/jersey-colour";

const SIZE = 96;
const cache = new Map<string, Promise<JerseyColour | null>>();

function readJersey(url: string): Promise<JerseyColour | null> {
  let p = cache.get(url);
  if (!p) {
    p = new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = SIZE;
          canvas.height = SIZE;
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (!ctx) return resolve(null);
          ctx.drawImage(img, 0, 0, SIZE, SIZE);
          resolve(jerseyColour(ctx.getImageData(0, 0, SIZE, SIZE).data, SIZE, SIZE));
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = url;
    });
    cache.set(url, p);
  }
  return p;
}

/**
 * The colour the player's page wears: their jersey's, read from the league
 * photo. Without a readable jersey it is a neutral near-black, never a
 * guessed colour: the hashed team palette gave teammates different colours
 * (one read from his shirt, one guessed). Starts neutral and settles once the
 * photo has been read.
 */
const NEUTRAL: JerseyColour = { hex: "#1f2328", ink: "#ffffff" };

export function useTeamColour(photoUrl: string | null): JerseyColour {
  const fallback = NEUTRAL;
  const [read, setRead] = useState<{ url: string; colour: JerseyColour | null } | null>(null);
  useEffect(() => {
    if (!photoUrl) return;
    let cancelled = false;
    readJersey(photoUrl).then((colour) => {
      if (!cancelled) setRead({ url: photoUrl, colour });
    });
    return () => {
      cancelled = true;
    };
  }, [photoUrl]);
  return (read?.url === photoUrl ? read.colour : null) ?? fallback;
}
