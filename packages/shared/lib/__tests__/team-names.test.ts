import { describe, expect, it } from "vitest";
import { shortTeamName, teamShortCode } from "../team-names";

describe("shortTeamName", () => {
  it("drops the club words", () => {
    expect(shortTeamName("Alviks Basketbollklubb")).toBe("Alviks");
    expect(shortTeamName("Fryshuset Basket Ungdomsklubb")).toBe("Fryshuset");
    expect(shortTeamName("Hammarby Basket")).toBe("Hammarby");
    expect(shortTeamName("IK Eos Lund")).toBe("Eos Lund");
    expect(shortTeamName("Södertälje BBK")).toBe("Södertälje");
    expect(shortTeamName("  Umeå   BSKT ")).toBe("Umeå BSKT");
  });

  it("keeps a name that is only club words", () => {
    expect(shortTeamName("Basketbollklubb")).toBe("Basketbollklubb");
    expect(shortTeamName("")).toBe("");
  });
});

describe("teamShortCode", () => {
  it("takes three letters of the short name, upper case", () => {
    expect(teamShortCode("Hammarby Basket")).toBe("HAM");
    expect(teamShortCode("IK Eos Lund")).toBe("EOS");
    expect(teamShortCode("Södertälje BBK")).toBe("SÖD");
    expect(teamShortCode("Luleå")).toBe("LUL");
  });

  it("skips punctuation and copes with short and empty names", () => {
    expect(teamShortCode("A.I.K. Basket")).toBe("AIK");
    expect(teamShortCode("KFUM")).toBe("KFU");
    expect(teamShortCode("")).toBe("");
  });
});
