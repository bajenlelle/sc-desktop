/**
 * A play's name in the reader's language: Swedish here (the English names are
 * eventLabel in events.ts). Shared by the web's watch view and the mobile app.
 */
import type { PlayByPlayEvent } from "../types/match";
import { eventLabel } from "./events";
import type { Lang } from "./lang";

export function svEventLabel(e: PlayByPlayEvent): string {
  const sub = e.subType?.toLowerCase() ?? "";
  switch (e.type) {
    case "2pt":
      return e.isSuccessful ? "Tvåa i" : "Tvåa miss";
    case "3pt":
      return e.isSuccessful ? "Trea i" : "Trea miss";
    case "freethrow":
      return e.isSuccessful ? "Straff i" : "Straff miss";
    case "rebound":
      if (sub === "offensivedeadball") return "Inkast";
      if (sub.includes("off")) return "Off. retur";
      if (sub.includes("def")) return "Def. retur";
      return "Retur";
    case "turnover":
      if (sub === "badpass") return "Dålig passning";
      if (sub === "ballhandling") return "Bollhantering";
      if (sub === "travel") return "Steg";
      if (sub === "24sec") return "Skottklocka";
      if (sub === "outofbounds") return "Utanför";
      return "Bolltapp";
    case "steal":
      return "Bollvinst";
    case "foul":
      if (sub === "offensive") return "Offensiv foul";
      if (["technical", "benchtechnical", "coachtechnical"].includes(sub)) return "Teknisk foul";
      if (sub === "unsportsmanlike") return "Osportslig foul";
      if (sub === "disqualifying") return "Diskvalificerande";
      if (sub === "flagrant" || sub === "disruptive") return "Flagrant foul";
      return "Foul";
    case "foulon":
      return "Fälld";
    case "block":
      return "Block";
    case "assist":
      return "Assist";
    case "timeout":
      return "Timeout";
    default:
      return e.type;
  }
}

export function eventLabelIn(e: PlayByPlayEvent, lang: Lang): string {
  return lang === "sv" ? svEventLabel(e) : eventLabel(e);
}
