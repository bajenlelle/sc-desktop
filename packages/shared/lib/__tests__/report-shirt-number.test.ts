import { describe, expect, it } from "vitest";
import {
  addSections,
  cleanShirtNumber,
  emptyDraft,
  parseReportDraft,
  sectionLabel,
  sectionPlayer,
  setSectionNumber,
  setSectionPlayer,
  shirtNumber,
  type ReportDraft,
} from "../report-draft";
import type { StatsCardPlayer } from "../stats-card";

const ALVA: StatsCardPlayer = { id: "1", name: "Alva Berg", number: "7", teamId: "10", teamName: "AIK" };
const INES: StatsCardPlayer = { id: "4", name: "Ines Ek", number: null, teamId: null, teamName: "Uppsala" };

const ids = () => {
  let n = 0;
  return () => `s${++n}`;
};

function draft(): ReportDraft {
  return addSections(emptyDraft(), [ALVA, INES], ids());
}

describe("cleanShirtNumber", () => {
  it("takes one to three digits, with or without # and spaces", () => {
    expect(cleanShirtNumber("23")).toBe("23");
    expect(cleanShirtNumber(" #00 ")).toBe("00");
    expect(cleanShirtNumber("0")).toBe("0");
  });
  it("refuses anything else", () => {
    expect(cleanShirtNumber("")).toBeNull();
    expect(cleanShirtNumber("1234")).toBeNull();
    expect(cleanShirtNumber("7a")).toBeNull();
    expect(cleanShirtNumber("-1")).toBeNull();
  });
});

describe("the coach's shirt number", () => {
  it("shows the games' number until the coach gives one", () => {
    const d = draft();
    expect(shirtNumber(d.sections[0])).toBe("7");
    expect(shirtNumber(d.sections[1])).toBeNull();
    expect(d.sections[0].number).toBeUndefined();
  });

  it("changes a number and adds one where there was none", () => {
    let d = setSectionNumber(draft(), "s1", "12");
    d = setSectionNumber(d, "s2", "#5");
    expect(shirtNumber(d.sections[0])).toBe("12");
    expect(shirtNumber(d.sections[1])).toBe("5");
    expect(sectionLabel(sectionPlayer(d.sections[0]))).toBe("#12 Alva Berg");
    // The player as the games know them is left alone.
    expect(d.sections[0].player.number).toBe("7");
  });

  it("takes a number away with an empty field", () => {
    const d = setSectionNumber(draft(), "s1", " ");
    expect(d.sections[0].number).toBeNull();
    expect(shirtNumber(d.sections[0])).toBeNull();
    expect(sectionLabel(sectionPlayer(d.sections[0]))).toBe("Alva Berg");
  });

  it("changes nothing for typing that isn't a number, or the number already shown", () => {
    const d = draft();
    expect(setSectionNumber(d, "s1", "seven")).toBe(d);
    expect(setSectionNumber(d, "s1", "7")).toBe(d);
    expect(setSectionNumber(d, "nope", "3")).toBe(d);
  });

  it("keeps the coach's number when a stats read replaces the player", () => {
    const d = setSectionNumber(draft(), "s1", "12");
    const read = setSectionPlayer(d, "s1", { ...ALVA, number: "9", teamName: "AIK Basket" });
    expect(read.sections[0].player.number).toBe("9");
    expect(shirtNumber(read.sections[0])).toBe("12");
  });

  it("survives a save and read, and a stored number that isn't one is dropped", () => {
    const d = setSectionNumber(setSectionNumber(draft(), "s1", ""), "s2", "12");
    const back = parseReportDraft(JSON.parse(JSON.stringify(d)))!;
    expect(back.sections[0].number).toBeNull();
    expect(back.sections[1].number).toBe("12");
    const raw = JSON.parse(JSON.stringify(d));
    raw.sections[0].number = "twelve";
    expect(parseReportDraft(raw)!.sections[0].number).toBeUndefined();
  });

  it("is the section's player for labels: unchanged object when the coach gave none", () => {
    const d = draft();
    expect(sectionPlayer(d.sections[0])).toBe(d.sections[0].player);
  });
});
