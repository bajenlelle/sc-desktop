/**
 * Keep React's development build from filling the web process in `tauri dev`.
 *
 * In development React records a User Timing measure for a component each
 * time it re-renders with changed props (its "Components" performance track)
 * and never clears one. WKWebView keeps every entry for the life of the page,
 * with the changed props attached: a playing video re-renders the editor many
 * times a second, and half an hour of that left 250,000 entries and several
 * hundred MB behind. Once the web process passes WebKit's strict memory line
 * (about 1.5 GB) it purges the frame of every paused video, on each pause, so
 * the player goes black whenever it stops and stays black while scrubbing,
 * until the app is restarted.
 *
 * React's production build records nothing, so released apps never had this.
 * Here each measure is dropped as soon as it has been recorded: whoever asked
 * for it still gets the entry back, and nothing piles up.
 *
 * React 19.2 also calls `console.timeStamp` for every component it renders
 * (the same track, newer API). WKWebView keeps those too: each switch to the
 * highlight editor's Timeline view added about 150 MB that never came back,
 * and the paused preview went black after a quarter of an hour (2026-12-05;
 * a production build of the same page stayed at 260 MB). Nothing in the app
 * reads them.
 *
 * The track also costs time, not only memory: for each component it draws
 * React diffs the props it was given and records a measure, about a fifth of
 * the game view's script time in `tauri dev` (2026-12-12, measured: a dragged
 * clip edge, a list of 460 plays). React decides once, as react-dom loads,
 * whether to keep the track at all: only when `console.timeStamp` is a
 * function. Taking it away here, before react-dom loads (main.tsx imports this
 * first), turns the whole track off in development. The measures above are
 * still dropped for anything else that records one.
 */
export function dropMeasuresAsRecorded(perf: Performance = performance): void {
  const measure = perf.measure.bind(perf);
  perf.measure = (...args: Parameters<Performance["measure"]>) => {
    const entry = measure(...args);
    perf.clearMeasures(args[0]);
    return entry;
  };
}

if (import.meta.env.DEV) {
  dropMeasuresAsRecorded();
  (console as { timeStamp?: unknown }).timeStamp = undefined;
}
