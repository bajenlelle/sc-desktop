import { describe, expect, it } from "vitest";
import { parseAcceptLanguage, parseLang, pickLang } from "../lang";

describe("parseAcceptLanguage", () => {
  it("orders by quality, keeping the header's order on ties", () => {
    expect(parseAcceptLanguage("sv-SE,sv;q=0.9,en;q=0.8")).toEqual(["sv-SE", "sv", "en"]);
    expect(parseAcceptLanguage("en;q=0.5, ar, sv;q=0.5")).toEqual(["ar", "en", "sv"]);
  });

  it("drops wildcards, zero quality and empty input", () => {
    expect(parseAcceptLanguage("*, en;q=0")).toEqual([]);
    expect(parseAcceptLanguage(null)).toEqual([]);
  });
});

describe("pickLang", () => {
  it("takes the reader's choice first", () => {
    expect(pickLang("en", ["sv-SE"])).toBe("en");
    expect(pickLang("sv", ["en-US"])).toBe("sv");
  });

  it("is English only when the first language is English", () => {
    expect(pickLang(null, ["en-GB", "sv"])).toBe("en");
    expect(pickLang(null, ["sv-SE", "en"])).toBe("sv");
    expect(pickLang(null, ["ar", "en"])).toBe("sv");
    expect(pickLang("fr", [])).toBe("sv");
  });

  it("parses only the two languages", () => {
    expect(parseLang("sv")).toBe("sv");
    expect(parseLang("de")).toBeNull();
  });
});
