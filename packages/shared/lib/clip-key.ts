/**
 * How a clip is keyed wherever plays and a coach's own clips sit side by
 * side: a play's "<match>:<event>", a custom clip's "<match>:c:<clip id>"
 * (custom-clip.ts). No imports, so any module can key a clip.
 */

/** The clip's key beside a play's "<match>:<event>": "<match>:c:<clip id>". */
export function customClipKey(matchId: string, clipId: string): string {
  return `${matchId}:c:${clipId}`;
}

/** What a clip key names: a play or a custom clip. Null for anything else. */
export type ClipRef = { kind: "play"; matchId: string; eventId: number } | { kind: "custom"; matchId: string; clipId: string };

export function parseClipKey(key: string): ClipRef | null {
  const custom = /^(.+):c:([0-9a-fA-F-]{36})$/.exec(key);
  if (custom) return { kind: "custom", matchId: custom[1], clipId: custom[2] };
  const play = /^(.+):(-?\d+)$/.exec(key);
  if (play) return { kind: "play", matchId: play[1], eventId: Number(play[2]) };
  return null;
}

/** Whether a key is a custom clip's. */
export const isCustomClipKey = (key: string): boolean => /:c:[0-9a-fA-F-]{36}$/.test(key);

