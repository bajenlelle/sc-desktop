import { ChartNoAxesGantt, ListVideo } from "lucide-react";
import { useToolbarCompact } from "@/components/shell/toolbar";
import { SegmentedControl } from "@/components/ui/segmented-control";
import type { HighlightView } from "@/lib/prefs";

/**
 * A highlight's two views of the same video: its plays as a list beside a large preview, and the timeline. One
 * control at the toolbar's leading edge, as the game page's Game | Stats | Details: the title and the actions leave
 * no stable centre. Both ways, so neither reads as a step you can't take back.
 */
export function HighlightViewSwitch({ value, onChange }: { value: HighlightView; onChange: (view: HighlightView) => void }) {
  const compact = useToolbarCompact();
  const name = (text: string) => (compact ? <span className="sr-only">{text}</span> : text);
  return (
    <SegmentedControl
      size="md"
      aria-label="View"
      value={value}
      onValueChange={onChange}
      options={[
        { value: "review", label: name("Plays"), icon: <ListVideo />, title: "The plays in the video, with the preview large" },
        { value: "timeline", label: name("Timeline"), icon: <ChartNoAxesGantt />, title: "Every clip on a timeline: trim, effects, text and music" },
      ]}
    />
  );
}
