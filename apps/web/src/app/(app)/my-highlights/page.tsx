import { redirect } from "next/navigation";

/**
 * My highlights moved into "Your games" (/my-games): club players have it as
 * their second tab, and its "Clip it yourself" carries the desktop pitch that
 * lived here. Old links and emails land there.
 */
export default function MyHighlightsPage(): never {
  redirect("/my-games");
}
