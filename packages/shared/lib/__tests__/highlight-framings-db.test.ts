import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { findHighlightFramings, keptToResult, parseObservation } from "../highlight-framings-db";
import { sampleTimes, type ClipObservation } from "../highlight-framing";
import type { VideoFingerprint } from "../video-fingerprint";

const OBS: ClipObservation = {
  frames: [0.6, 0.55, 0.5, 0.45, 0.4, 0.35, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3].map((x, i) => ({ image: i + 1, x, cameraCut: false })),
  releaseImage: 10,
  rimX: 0.25,
  madeImage: 11,
  identity: "likely",
  note: "",
};
const FP: VideoFingerprint = { version: 1, durationMs: 7_200_000, offsetsS: [1, 2, 3], hashes: ["0123456789abcdef", "fedcba9876543210", "0000000000000000"], key: "k".repeat(64) };

function rpc(rows: unknown[]): SupabaseClient {
  return { rpc: async () => ({ data: rows, error: null }) } as unknown as SupabaseClient;
}

describe("parseObservation", () => {
  it("reads a stored observation and refuses what isn't one", () => {
    expect(parseObservation(JSON.parse(JSON.stringify(OBS)))).toEqual(OBS);
    expect(parseObservation({ ...OBS, identity: "maybe" })).toBeNull();
    expect(parseObservation({ ...OBS, frames: [{ image: 1 }] })).toBeNull();
    expect(parseObservation(null)).toBeNull();
  });
});

describe("findHighlightFramings", () => {
  it("keeps the closest matching row for each play", async () => {
    const found = await findHighlightFramings(
      rpc([
        { event_id: 7, window_start: 100, window_end: 103, observation: OBS, distances: [0, 1, 0], duration_delta_ms: 0 },
        { event_id: 7, window_start: 200, window_end: 203, observation: OBS, distances: [0, 2, 0], duration_delta_ms: 0 },
        { event_id: 8, window_start: 300, window_end: 303, observation: OBS, distances: [60, 60, 60], duration_delta_ms: 0 },
        { event_id: 9, window_start: 400, window_end: 403, observation: { frames: "no" }, distances: [0, 0, 0], duration_delta_ms: 0 },
      ]),
      FP,
      "4242",
    );
    expect([...found.keys()]).toEqual([7]);
    expect(found.get(7)!.window).toEqual({ start: 100, end: 103 });
  });
});

describe("keptToResult", () => {
  it("gives the pan for the sampled stretch, and says a shot's release was seen", () => {
    const r = keptToResult({ window: { start: 100, end: 103 }, observation: OBS }, 0.3164, true);
    const times = sampleTimes(100, 103);
    expect(r.keyframes.length).toBeGreaterThan(0);
    expect(r.keyframes[0].t).toBeGreaterThanOrEqual(times[0]);
    expect(r.shotMissing).toBe(false);
    expect(keptToResult({ window: { start: 100, end: 103 }, observation: { ...OBS, releaseImage: null } }, 0.3164, true).shotMissing).toBe(true);
  });
});
