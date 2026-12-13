"use client";

/**
 * What the reader has watched, for a report read inside the app by someone
 * it was sent to (/reports/[id]): the clip files already watched, ticked on
 * their posters and skipped by Play all's start, and the hook that records
 * each one as it is watched (record_scouting_report_read, by clip KEY so an
 * updated link keeps them). The public page (/r) and the coach's own reading
 * have no provider: nothing is ticked or recorded.
 */
import { createContext, useContext, type ReactNode } from "react";

export interface ReportReading {
  watched: ReadonlySet<string>;
  /** Once per play of a clip that reaches the watched point. */
  onWatched: (clipKey: string) => void;
}

const ReadingContext = createContext<ReportReading | null>(null);

export function ReportReadingProvider({ value, children }: { value: ReportReading; children: ReactNode }) {
  return <ReadingContext.Provider value={value}>{children}</ReadingContext.Provider>;
}

export function useReportReading(): ReportReading | null {
  return useContext(ReadingContext);
}

const NONE: ReadonlySet<string> = new Set();

/** The clip files watched so far; empty where nothing is recorded. */
export function useWatchedClips(): ReadonlySet<string> {
  return useReportReading()?.watched ?? NONE;
}
