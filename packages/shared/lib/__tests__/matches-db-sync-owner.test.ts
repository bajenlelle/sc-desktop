import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isNotOwnGameError, updateSyncPoint } from "../matches-db";

/** Thenable chain double: records the update, eq and select args, resolves to `result`. */
function mockClient(result: { data: unknown; error: unknown }) {
  const calls: { method: string; args: unknown[] }[] = [];
  const builder: Record<string, unknown> = {};
  for (const m of ["update", "eq", "select"]) {
    builder[m] = (...args: unknown[]) => {
      calls.push({ method: m, args });
      return builder;
    };
  }
  builder.then = (resolve: (v: unknown) => void) => resolve(result);
  const client = { from: vi.fn(() => builder) } as unknown as SupabaseClient;
  return { client, argsOf: (method: string) => calls.find((c) => c.method === method)?.args };
}

const sync = { syncVideoTime: 42, syncRealWorldTime: "2026-12-13T15:00:00Z" };

describe("updateSyncPoint", () => {
  it("saves the sync on the caller's own game and reads back that a row took it", async () => {
    const { client, argsOf } = mockClient({ data: [{ id: "m1" }], error: null });
    await expect(updateSyncPoint(client, "m1", sync, { moved: false })).resolves.toEqual({ clearedShippedClips: 0 });
    expect(argsOf("update")).toEqual([{ sync_point: sync }]);
    expect(argsOf("eq")).toEqual(["id", "m1"]);
    expect(argsOf("select")).toEqual(["id"]);
  });

  it("throws on another coach's copy (opened from a shared playlist) instead of looking saved", async () => {
    const { client } = mockClient({ data: [], error: null });
    const err = await updateSyncPoint(client, "m1", sync, { moved: false }).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(isNotOwnGameError(err)).toBe(true);
    expect((err as Error).message).toBe("The sync wasn't saved: this game belongs to the coach who imported it.");
  });

  it("a database error throws as before, and isn't taken for another coach's game", async () => {
    const { client } = mockClient({ data: null, error: { message: "boom" } });
    const err = await updateSyncPoint(client, "m1", sync).catch((e) => e);
    expect((err as Error).message).toBe("Failed to update sync point: boom");
    expect(isNotOwnGameError(err)).toBe(false);
  });
});
