import { describe, expect, it } from "vitest";
import { formatOauthArrival, isNewAccount, parseOauthArrival, parseOauthProvider } from "../new-account";

const NOW = Date.parse("2026-12-10T14:00:00Z");

describe("isNewAccount", () => {
  it("is new when the account was created moments ago", () => {
    expect(isNewAccount("2026-12-10T13:59:50Z", NOW)).toBe(true);
  });

  it("is new up to the edge of the window", () => {
    expect(isNewAccount("2026-12-10T13:55:00Z", NOW)).toBe(true);
  });

  it("is not new once the window has passed", () => {
    expect(isNewAccount("2026-12-10T13:54:59Z", NOW)).toBe(false);
    expect(isNewAccount("2026-11-02T08:00:00Z", NOW)).toBe(false);
  });

  it("takes its own window", () => {
    expect(isNewAccount("2026-12-10T13:50:00Z", NOW, 15 * 60_000)).toBe(true);
  });

  it("allows a server clock a little ahead of this one", () => {
    expect(isNewAccount("2026-12-10T14:00:20Z", NOW)).toBe(true);
  });

  it("is not new when the stamp is far in the future", () => {
    expect(isNewAccount("2026-12-10T15:00:00Z", NOW)).toBe(false);
  });

  it("is not new without a usable date", () => {
    expect(isNewAccount(undefined, NOW)).toBe(false);
    expect(isNewAccount(null, NOW)).toBe(false);
    expect(isNewAccount("", NOW)).toBe(false);
    expect(isNewAccount("yesterday", NOW)).toBe(false);
  });
});

describe("parseOauthProvider", () => {
  it("knows Apple and Google", () => {
    expect(parseOauthProvider("apple")).toBe("apple");
    expect(parseOauthProvider("google")).toBe("google");
  });

  it("refuses anything else", () => {
    expect(parseOauthProvider("github")).toBeNull();
    expect(parseOauthProvider("Apple")).toBeNull();
    expect(parseOauthProvider("")).toBeNull();
    expect(parseOauthProvider(null)).toBeNull();
  });
});

describe("oauth arrival", () => {
  it("round-trips a new account and a returning one", () => {
    expect(parseOauthArrival(formatOauthArrival("apple", true))).toEqual({ provider: "apple", isNew: true });
    expect(parseOauthArrival(formatOauthArrival("google", false))).toEqual({ provider: "google", isNew: false });
  });

  it("reads the stored form", () => {
    expect(formatOauthArrival("apple", true)).toBe("apple:new");
    expect(parseOauthArrival("google:returning")).toEqual({ provider: "google", isNew: false });
  });

  it("refuses anything it didn't write", () => {
    expect(parseOauthArrival(null)).toBeNull();
    expect(parseOauthArrival("")).toBeNull();
    expect(parseOauthArrival("apple")).toBeNull();
    expect(parseOauthArrival("github:new")).toBeNull();
    expect(parseOauthArrival("apple:maybe")).toBeNull();
    expect(parseOauthArrival("apple:new:extra")).toBeNull();
  });
});
