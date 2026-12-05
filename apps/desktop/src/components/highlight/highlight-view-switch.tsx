import { ChartNoAxesGantt, ListVideo } from "lucide-react";
import { SegmentedControl } from "@/components/ui/segmented-control";
import type { HighlightView } from "@/lib/prefs";

/**
 * A highlight's two views of the same video: its plays as a list beside a large preview, and the timeline. One
 * control at the toolbar's leading edge, as the game page's Game | Stats | Details: the title and the actions leave
 * no stable centre. Both ways, so neither reads as a step you can't take back.
 *
 * Its words always show, however narrow the toolbar (2026-12-05): with icons only nobody could tell the Timeline was
 * there, and a highlight's name is long enough that the bar was compact almost every time. The title is cut short
 * instead; the actions still drop their labels as the bar narrows.
 */
export function HighlightViewSwitch({ value, onChange }: { value: HighlightView; onChange: (view: HighlightView) => void }) {
  return (
    <SegmentedControl
      size="md"
      aria-label="View"
      value={value}
      onValueChange={onChange}
      options={[
        { value: "review", label: "Plays", icon: <ListVideo />, title: "The plays in the video, with the preview large" },
        { value: "timeline", label: "Timeline", icon: <ChartNoAxesGantt />, title: "Every clip on a timeline: trim, effects, text and music" },
      ]}
    />
  );
}
