import { ChartColumn, Film, SlidersHorizontal } from "lucide-react";
import { useToolbarNavCompact } from "@/components/shell/toolbar";
import { SegmentedControl } from "@/components/ui/segmented-control";

export type GameViewMode = "game" | "stats" | "details";

/**
 * The game page's three views: the game itself, the game as numbers, and its
 * settings, as one control in the same place on every toolbar. Leading, not
 * centred, for the reason the playlist's Clips | Report switch is
 * (playlist-view-switch.tsx): the game view's toolbar carries a wide "Adding
 * to" control and a long title, which leave no stable centre.
 *
 * Each view draws its own toolbar, so the switch is a new control after every
 * click: its fill keeps one name (`layoutId`) and springs over from the pill it
 * left, as the team page's does within one toolbar.
 */
export function GameViewSwitch({ value, onChange }: { value: GameViewMode; onChange: (view: GameViewMode) => void }) {
  const compact = useToolbarNavCompact();
  const name = (text: string) => (compact ? <span className="sr-only">{text}</span> : text);
  return (
    <SegmentedControl
      size="md"
      layoutId="game-view-switch-fill"
      aria-label="View"
      value={value}
      onValueChange={onChange}
      options={[
        { value: "game", label: name("Game"), icon: <Film />, title: "The whole game: its video, its plays and its score" },
        { value: "stats", label: name("Stats"), icon: <ChartColumn />, title: "Box score, shots and lineups" },
        { value: "details", label: name("Details"), icon: <SlidersHorizontal />, title: "Title, video, sync and rosters" },
      ]}
    />
  );
}
