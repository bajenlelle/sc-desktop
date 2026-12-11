import { describe, expect, it } from "vitest";
import {
  compareVersions,
  shouldOfferFoundUpdate,
  UPDATE_RECHECK_MS,
  UPDATE_RETRY_MS,
  updateCheckDue,
} from "../update-offer";

describe("compareVersions", () => {
  it("orders by numeric parts, not as text", () => {
    expect(compareVersions("1.10.0", "1.9.0")).toBeGreaterThan(0);
    expect(compareVersions("1.9.2", "1.10.0")).toBeLessThan(0);
    expect(compareVersions("2.0.0", "1.99.99")).toBeGreaterThan(0);
  });

  it("treats a leading v and missing parts as the same version", () => {
    expect(compareVersions("v1.10.0", "1.10.0")).toBe(0);
    expect(compareVersions("1.10", "1.10.0")).toBe(0);
  });
});

describe("shouldOfferFoundUpdate", () => {
  it("shows a found release when nothing was dismissed", () => {
    expect(shouldOfferFoundUpdate({ found: "1.11.0", showing: false, dismissed: null })).toBe(true);
  });

  it("leaves the card alone while it is already showing", () => {
    expect(shouldOfferFoundUpdate({ found: "1.12.0", showing: true, dismissed: null })).toBe(false);
  });

  it("keeps a dismissed version dismissed", () => {
    expect(shouldOfferFoundUpdate({ found: "1.11.0", showing: false, dismissed: "1.11.0" })).toBe(false);
    expect(shouldOfferFoundUpdate({ found: "v1.11.0", showing: false, dismissed: "1.11.0" })).toBe(false);
  });

  it("brings the card back for a newer release than the dismissed one", () => {
    expect(shouldOfferFoundUpdate({ found: "1.12.0", showing: false, dismissed: "1.11.0" })).toBe(true);
    expect(shouldOfferFoundUpdate({ found: "1.10.0", showing: false, dismissed: "1.11.0" })).toBe(false);
  });
});

describe("updateCheckDue", () => {
  const MIN = 60_000;
  const t0 = 1_000_000_000_000;

  it("waits the recheck interval after a check that reached the server", () => {
    const ok = { lastAttemptAt: t0, lastOkAt: t0, failuresInRow: 0 };
    expect(updateCheckDue({ ...ok, now: t0 + UPDATE_RECHECK_MS - 1 })).toBe(false);
    expect(updateCheckDue({ ...ok, now: t0 + UPDATE_RECHECK_MS })).toBe(true);
  });

  it("is due at once after the computer slept past the interval", () => {
    expect(updateCheckDue({ now: t0 + 10 * 60 * MIN, lastAttemptAt: t0, lastOkAt: t0, failuresInRow: 0 })).toBe(true);
  });

  it("tries a failed check again after 2, 10 and then 30 minutes", () => {
    const failed = (failuresInRow: number, after: number) =>
      updateCheckDue({ now: t0 + after, lastAttemptAt: t0, lastOkAt: t0 - UPDATE_RECHECK_MS, failuresInRow });
    expect(UPDATE_RETRY_MS).toEqual([2 * MIN, 10 * MIN, 30 * MIN]);
    expect(failed(1, 2 * MIN - 1)).toBe(false);
    expect(failed(1, 2 * MIN)).toBe(true);
    expect(failed(2, 10 * MIN - 1)).toBe(false);
    expect(failed(2, 10 * MIN)).toBe(true);
    expect(failed(3, 30 * MIN - 1)).toBe(false);
    expect(failed(3, 30 * MIN)).toBe(true);
  });

  it("keeps trying every 30 minutes while the checks keep failing", () => {
    const now = t0 + 30 * MIN;
    expect(updateCheckDue({ now: now - 1, lastAttemptAt: t0, lastOkAt: null, failuresInRow: 9 })).toBe(false);
    expect(updateCheckDue({ now, lastAttemptAt: t0, lastOkAt: null, failuresInRow: 9 })).toBe(true);
  });

  it("retries a failed startup check although no check ever reached the server", () => {
    expect(updateCheckDue({ now: t0 + 2 * MIN, lastAttemptAt: t0, lastOkAt: null, failuresInRow: 1 })).toBe(true);
  });

  it("goes back to the recheck interval once a check reaches the server", () => {
    const later = t0 + 40 * MIN;
    expect(updateCheckDue({ now: later + 30 * MIN, lastAttemptAt: later, lastOkAt: later, failuresInRow: 0 })).toBe(false);
  });

  it("is due when no check has run yet", () => {
    expect(updateCheckDue({ now: t0, lastAttemptAt: null, lastOkAt: null, failuresInRow: 0 })).toBe(true);
  });
});
