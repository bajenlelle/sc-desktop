/**
 * Headless UI harness (docs/headless-ui.md): every Tauri command the front
 * end sends, answered in the browser. `vite --mode headless` puts this script
 * ahead of src/main.tsx (vite.config.ts), so the mocks exist before any app
 * module evaluates; no other mode ever loads it.
 *
 * A command nobody answers here is logged once (`headless: unmocked <cmd>`)
 * and rejected, so a new native call shows up in a spec's output instead of
 * hanging. The native work (export, frames, posters) rejects with
 * `headless: native`, so a spec that reaches it fails loudly.
 */
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";

/** From vite.config.ts, in headless mode only. */
declare const __HEADLESS__: { port: number; deviceId: string; fixturesDir: string };
declare const __APP_VERSION__: string;

declare global {
  interface Window {
    /** URLs the app asked the system browser to open, in order, for assertions. */
    __headlessOpened: string[];
    /** read_file / delete_file's disk: a spec may put bytes here before a step reads them. */
    __headlessFiles: Map<string, Uint8Array>;
    /** The video files list_video_files finds in a folder (path → files): a spec may put some there; any other folder doesn't exist. */
    __headlessVideoDirs?: Record<string, { path: string; file_name: string; size: number }[]>;
    /** The hard cuts find_cuts reports for any stretch of any video: a spec may set them before a step looks. */
    __headlessCuts?: number[];
    /** What the updater finds (the plugin's metadata: rid, version, body…): a spec sets it to show the update card. */
    __headlessUpdate?: Record<string, unknown>;
    /** While set, the updater's check fails with this error, as it does offline; a spec clears it to bring the network back. */
    __headlessUpdateCheckError?: string;
    /** Where the app runs (Tauri's resourceDir); Applications unless a spec says otherwise. */
    __headlessResourceDir?: string;
    /** The error an install ends with, when a spec wants one; else the install works. */
    __headlessInstallError?: string;
    /** The window's native full screen, as set_fullscreen left it (is_fullscreen answers with it). */
    __headlessFullscreen: boolean;
    /** Set up by mockWindows/mockIPC; `convertFileSrc` is the one piece written here. */
    __TAURI_INTERNALS__: { convertFileSrc: (filePath: string, protocol?: string) => string };
  }
}

type Args = Record<string, unknown> | undefined;

const FIXTURE_VIDEO = `${__HEADLESS__.fixturesDir}/game.mp4`;
/** What make-fixture.sh writes: 2 minutes of 1280×720 at 25 fps. */
const FIXTURE_PROBE = { durationMs: 120_000, width: 1280, height: 720, fps: 25 };

/**
 * A stored path to any worktree's fixtures resolves to this server's own, so
 * worktrees that link a staging game to "their" fixture never break each other.
 */
function localPath(path: string): string {
  const fixture = path.match(/\/headless\/fixtures\/([^/]+)$/);
  return fixture ? `${__HEADLESS__.fixturesDir}/${fixture[1]}` : path;
}

/** The stream protocol's stand-in: Vite serves the file, Range requests included. */
function fileUrl(path: string): string {
  const encoded = localPath(path).split("/").map(encodeURIComponent).join("/");
  return `${window.location.origin}/@fs${encoded}`;
}

const native = (cmd: string) => () => Promise.reject(`headless: native ${cmd}`);
const none = () => null;

window.__headlessOpened = [];
window.__headlessFullscreen = false;
window.__headlessFiles = new Map();
let nextListenerId = 1;

const commands: Record<string, (args: Args) => unknown> = {
  // One device per worktree in staging's registry, not one per run. Without
  // HEADLESS_DEVICE_ID the identity is unavailable, as when the Rust side fails.
  get_device_identity: () =>
    __HEADLESS__.deviceId
      ? { hardwareId: __HEADLESS__.deviceId, hostName: `headless-${__HEADLESS__.port}` }
      : Promise.reject("headless: no HEADLESS_DEVICE_ID"),
  get_temp_dir: () => "/tmp",
  // A folder's video files, as the bulk relink and Details' look for a moved file scan them.
  list_video_files: (args) => window.__headlessVideoDirs?.[String(args?.dir)] ?? Promise.reject("Not a folder"),
  probe_video: (args) =>
    localPath(String(args?.path)) === FIXTURE_VIDEO ? FIXTURE_PROBE : Promise.reject("probe_video: could not read the video"),
  read_file: (args) => {
    const bytes = window.__headlessFiles.get(String(args?.path));
    return bytes ? bytes.slice().buffer : Promise.reject(`read_file: no such file ${String(args?.path)}`);
  },
  delete_file: (args) => {
    window.__headlessFiles.delete(String(args?.path));
    return null;
  },
  menu_set_enabled: none,
  menu_set_text: none,
  menu_game_tabs: none,
  menu_open_games: none,
  menu_set_go_keys: none,
  menu_remove_go_item: none,
  menu_sync_theme: none,
  menu_sync_timeline: none,
  grab_frames: native("grab_frames"),
  // The cuts a spec has set inside the stretch asked about; none otherwise.
  find_cuts: (args) => {
    const start = Number(args?.start ?? 0);
    const end = start + Number(args?.duration ?? 0);
    return (window.__headlessCuts ?? []).filter((t) => t >= start && t <= end);
  },
  extract_poster_frame: native("extract_poster_frame"),
  extract_clip_poster: native("extract_clip_poster"),
  export_playlist: native("export_playlist"),
  export_clip_for_ship: native("export_clip_for_ship"),
  // No export ever starts here, so there is never one to cancel.
  cancel_export: none,

  "plugin:app|version": () => __APP_VERSION__,
  "plugin:updater|check": () => {
    if (window.__headlessUpdateCheckError) throw window.__headlessUpdateCheckError;
    return window.__headlessUpdate ?? null;
  },
  "plugin:updater|download": () => 2,
  "plugin:updater|install": () => {
    if (window.__headlessInstallError) throw window.__headlessInstallError;
    return null;
  },
  "plugin:path|resolve_directory": () => window.__headlessResourceDir ?? "/Applications/Scoutable.app/Contents/Resources",
  "plugin:resources|close": none,
  // The install stops what ffmpeg is doing first, and lets it go on when the install fails.
  stop_all_exports: none,
  resume_exports: none,
  "plugin:deep-link|get_current": none,
  "plugin:dialog|open": (args) => {
    const options = (args?.options ?? {}) as { directory?: boolean; multiple?: boolean };
    const picked = options.directory ? __HEADLESS__.fixturesDir : FIXTURE_VIDEO;
    return options.multiple ? [picked] : picked;
  },
  "plugin:opener|open_url": (args) => {
    window.__headlessOpened.push(String(args?.url));
    return null;
  },
  "plugin:process|restart": none,
  "plugin:process|exit": none,
  "plugin:event|listen": () => nextListenerId++,
  "plugin:event|unlisten": none,
  "plugin:event|emit": none,
  "plugin:event|emit_to": none,
};

/**
 * Window queries answer as a focused, windowed app; window and webview setters do nothing, except full screen,
 * which is remembered so is_fullscreen says what set_fullscreen asked for (the player's full screen polls it).
 */
function windowDefault(cmd: string, payload: Args): unknown {
  if (cmd === "plugin:window|set_fullscreen") {
    window.__headlessFullscreen = !!payload?.value;
    return null;
  }
  if (cmd === "plugin:window|is_fullscreen") return window.__headlessFullscreen;
  if (cmd === "plugin:window|is_focused" || cmd === "plugin:window|is_visible") return true;
  if (cmd.startsWith("plugin:window|is_")) return false;
  if (cmd === "plugin:window|scale_factor") return window.devicePixelRatio;
  if (cmd === "plugin:window|inner_size" || cmd === "plugin:window|outer_size") {
    return { width: window.innerWidth, height: window.innerHeight };
  }
  if (cmd === "plugin:window|inner_position" || cmd === "plugin:window|outer_position") return { x: 0, y: 0 };
  return null;
}

const warned = new Set<string>();

mockWindows("main");
mockIPC(async (cmd, payload) => {
  const answer = commands[cmd];
  if (answer) return answer(payload as Args);
  if (cmd.startsWith("plugin:window|") || cmd.startsWith("plugin:webview|")) return windowDefault(cmd, payload as Args);
  // Sentry's IPC transport: a headless run reports nothing.
  if (cmd.startsWith("plugin:sentry|")) return null;
  if (!warned.has(cmd)) {
    warned.add(cmd);
    console.warn("headless: unmocked", cmd);
  }
  throw `headless: unmocked ${cmd}`;
});
window.__TAURI_INTERNALS__.convertFileSrc = (filePath: string) => fileUrl(filePath);
