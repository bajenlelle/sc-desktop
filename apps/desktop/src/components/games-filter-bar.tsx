import * as React from "react";
import { CalendarDays, Cloud, ListFilter, Trophy, TriangleAlert } from "lucide-react";
import { EMPTY_FILTER, filterIsOn, type LibraryFilter, type LibraryScope, type VideoKind } from "@scoutable/shared/lib/library-summary";
import { quietControl, quietState } from "@/components/ui/filter-button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { ClearFiltersRow, FilterPopover, FilterToken } from "@/components/plays/plays-filter-bar";
import type { MenuField, MenuValue } from "@/components/plays/filter-menu";
import { cn } from "@/lib/utils";

/** A value the library has, with how many games carry it. */
export interface CountedValue {
  value: string;
  label: string;
  count: number;
}

const toggled = (list: readonly string[], value: string) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

/**
 * The Games page's filters, as the plays lists keep theirs (Linear): whose games (the space's team, the other
 * teams', all), Filter with the league, the season and where the video is, and Needs attention while any game
 * needs it. A field is in the menu only where the library has more than one value. What is on shows as tokens
 * that open their field or take it off.
 */
export function GamesFilterBar({
  filter,
  onChange,
  teamName,
  leagues,
  seasons,
  videos,
  attentionCount,
}: {
  filter: LibraryFilter;
  onChange: (next: LibraryFilter) => void;
  /** The space's team; null hides the scope. */
  teamName: string | null;
  leagues: readonly CountedValue[];
  seasons: readonly CountedValue[];
  videos: readonly CountedValue[];
  attentionCount: number;
}) {
  const [open, setOpen] = React.useState(false);
  const [page, setPage] = React.useState<string | null>(null);

  const values = (list: readonly CountedValue[]): MenuValue[] => list.map((v) => ({ value: v.value, label: `${v.label} · ${v.count}` }));
  const labelOf = (list: readonly CountedValue[], value: string) => list.find((v) => v.value === value)?.label ?? value;
  const fields: MenuField[] = [];
  const listField = (id: "leagues" | "seasons" | "video", name: string, icon: MenuField["icon"], list: readonly CountedValue[]) => {
    const chosen = filter[id] as readonly string[];
    fields.push({
      id,
      name,
      icon,
      values: values(list),
      isOn: (v) => chosen.includes(v),
      toggle: (v) => onChange({ ...filter, [id]: toggled(chosen, v) }),
      clear: () => onChange({ ...filter, [id]: [] }),
      count: chosen.length,
      summary: chosen.length === 1 ? labelOf(list, chosen[0]) : String(chosen.length),
    });
  };
  if (leagues.length > 1 || filter.leagues.length > 0) listField("leagues", "League", Trophy, leagues);
  if (seasons.length > 1 || filter.seasons.length > 0) listField("seasons", "Season", CalendarDays, seasons);
  if (videos.length > 1 || filter.video.length > 0) listField("video", "Video", Cloud, videos);
  const menuCount = filter.leagues.length + filter.seasons.length + filter.video.length;

  const tokens: { id: string; name: string; values: string; clear: () => void }[] = [];
  if (filter.leagues.length > 0)
    tokens.push({ id: "leagues", name: "League", values: filter.leagues.map((v) => labelOf(leagues, v)).join(", "), clear: () => onChange({ ...filter, leagues: [] }) });
  if (filter.seasons.length > 0)
    tokens.push({ id: "seasons", name: "Season", values: filter.seasons.map((v) => labelOf(seasons, v)).join(", "), clear: () => onChange({ ...filter, seasons: [] }) });
  if (filter.video.length > 0)
    tokens.push({ id: "video", name: "Video", values: filter.video.map((v) => labelOf(videos, v)).join(", "), clear: () => onChange({ ...filter, video: [] as VideoKind[] }) });

  const showAttention = attentionCount > 0 || filter.attention;
  if (!teamName && fields.length === 0 && !showAttention && !filterIsOn(filter)) return null;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {teamName && (
          <SegmentedControl<LibraryScope>
            aria-label="Whose games"
            value={filter.scope}
            onValueChange={(scope) => onChange({ ...filter, scope })}
            options={[
              { value: "all", label: "All games" },
              { value: "team", label: <span className="max-w-40 truncate">{teamName}</span>, title: `${teamName}'s games` },
              { value: "opponents", label: "Other teams", title: `Games ${teamName} didn't play` },
            ]}
          />
        )}
        {fields.length > 0 && (
          <FilterPopover
            open={open}
            onOpenChange={setOpen}
            page={page}
            onPage={setPage}
            fields={fields}
            footer={menuCount > 0 ? <ClearFiltersRow onClear={() => onChange({ ...filter, leagues: [], seasons: [], video: [] })} /> : undefined}
            trigger={
              <button
                type="button"
                aria-label={menuCount > 0 ? `Filters, ${menuCount} on` : "Filters"}
                className={cn(quietControl, quietState(menuCount > 0), "text-xs font-medium [&_svg]:size-3.5")}
              >
                <ListFilter />
                Filter
                {menuCount > 0 && <span className="nums">{menuCount}</span>}
              </button>
            }
          />
        )}
        {showAttention && (
          <button
            type="button"
            aria-pressed={filter.attention}
            data-filter="attention"
            title="Games whose video can't play, or whose plays may be in the wrong place"
            onClick={() => onChange({ ...filter, attention: !filter.attention })}
            className={cn(quietControl, quietState(filter.attention), "text-xs font-medium [&_svg]:size-3.5")}
          >
            <TriangleAlert className={cn(!filter.attention && "text-amber-600 dark:text-amber-400")} />
            Needs attention
            <span className="nums">{attentionCount}</span>
          </button>
        )}
        {filterIsOn(filter) && (
          <button
            type="button"
            onClick={() => onChange(EMPTY_FILTER)}
            className={cn(quietControl, "text-xs text-muted-foreground")}
          >
            Clear
          </button>
        )}
      </div>
      {tokens.length > 0 && (
        <div role="group" aria-label="Filters on" className="flex min-w-0 flex-wrap items-center gap-1.5">
          {tokens.map((t) => (
            <FilterToken
              key={t.id}
              name={t.name}
              op="is"
              values={t.values}
              onEdit={() => {
                setPage(t.id);
                setOpen(true);
              }}
              onRemove={t.clear}
            />
          ))}
        </div>
      )}
    </div>
  );
}
