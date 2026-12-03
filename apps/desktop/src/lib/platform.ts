/**
 * The one platform signal the webview has without a round-trip. WKWebView
 * always carries "Macintosh"; WebView2 carries "Windows". Everything
 * macOS-specific in CSS keys off `html[data-platform]`, set before first
 * paint from main.tsx, so Windows keeps its standard window and opaque chrome.
 */
export type Platform = "macos" | "windows" | "other";

export const PLATFORM: Platform = /Macintosh/.test(navigator.userAgent)
  ? "macos"
  : /Windows/.test(navigator.userAgent)
    ? "windows"
    : "other";

export const IS_MACOS = PLATFORM === "macos";

export function applyPlatformAttribute() {
  document.documentElement.dataset.platform = PLATFORM;
}

/** A ⌘ shortcut as this platform writes it: "⌘D" on macOS, "Ctrl D" elsewhere (as the sidebar and toolbar do). */
export const modKey = (key: string) => (IS_MACOS ? `⌘${key}` : `Ctrl ${key}`);

/** The Option key's name here: "Option" on macOS, "Alt" elsewhere. */
export const ALT_KEY_NAME = IS_MACOS ? "Option" : "Alt";

/** The Return key as a hint: "↵" on macOS, "Enter" elsewhere. */
export const ENTER_KEY = IS_MACOS ? "↵" : "Enter";
