use std::fs::File;
use std::io::{Read, Seek, SeekFrom};

use http_range::HttpRange;
use percent_encoding::percent_decode_str;
use tauri::http::{Method, Response, StatusCode};

mod device_identity;
mod export_jobs;
mod video_frames;
mod menu;

use export_jobs::{partial_output_path, ExportJobs, JobHandle, TempFiles, EXPORT_CANCELLED};
use std::sync::Arc;

// ---------------------------------------------------------------------------
// Export command
// ---------------------------------------------------------------------------

#[derive(serde::Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum ExportSegment {
    Clip {
        video_path: String,
        start: f64,
        end: f64,
        /// Vertical-export pan path: segment-relative times (seconds from the
        /// clip's start) + normalized crop-window centers (0..1 of source
        /// width). Sorted and non-empty when present (TS toSegmentKeyframes
        /// guarantees both). Ignored for 16:9 exports.
        #[serde(default)]
        crop_keyframes: Option<Vec<CropKf>>,
        /// Full-frame PNGs drawn over the clip, each between two
        /// segment-relative times. Empty when the clip has nothing on it.
        #[serde(default)]
        overlays: Vec<ClipOverlay>,
        /// The clip's output timeline in pieces, for drawings that hold a
        /// frame and slow-motion sections (cut by the app's clip-timeline.ts).
        /// Empty when the clip plays straight through.
        #[serde(default)]
        pieces: Vec<ClipPiece>,
        /// The clip's sound, 0..=1 (0 is silent); as recorded when left out.
        #[serde(default)]
        volume: Option<f64>,
        /// Stretches zoomed in on a point (a highlight's zooms, highlight-zoom.ts), segment-relative times.
        #[serde(default)]
        zooms: Vec<ZoomKf>,
        /// The slowed sound drops in pitch (a highlight's); a playlist's keeps it.
        #[serde(default)]
        pitch_slow: bool,
    },
    Text {
        text: String,
        duration_seconds: f64,
    },
    /// A card the app drew (a text or stats card) as a base64 PNG at the
    /// export's own size, so the editor's preview and the export share the
    /// same pixels.
    Image {
        png_base64: String,
        duration_seconds: f64,
        /// The card carries the brand itself (a highlight's end card): when it
        /// is the last segment, the watermark stops before it.
        #[serde(default)]
        unmarked: bool,
    },
}

/// Decode a drawn card and check it's a PNG of the export's size: the concat
/// filter needs every segment to share one WxH.
fn decode_card_png(png_base64: &str, vertical: bool) -> Result<Vec<u8>, String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(png_base64.trim())
        .map_err(|e| format!("Card image isn't valid base64: {e}"))?;
    let (w, h) = image::ImageReader::with_format(std::io::Cursor::new(&bytes), image::ImageFormat::Png)
        .into_dimensions()
        .map_err(|e| format!("Card image isn't a PNG: {e}"))?;
    let expected = if vertical { (1080, 1920) } else { (1280, 720) };
    if (w, h) != expected {
        return Err(format!("Card image is {w}x{h}, expected {}x{}", expected.0, expected.1));
    }
    Ok(bytes)
}

/// A full-frame transparent PNG at the export's own WxH, composited over a
/// clip segment between two times of the rendered segment (0 = its first
/// frame; held frames and slow motion count): a clip's note pill for the
/// whole clip, a drawing while its frame is held.
#[derive(serde::Deserialize)]
struct ClipOverlay {
    png_base64: String,
    /// One loop of an overlay that moves (a ring that turns), at
    /// OVERLAY_LOOP_FPS: repeated over the window in place of `png_base64`.
    /// Empty for one that stands still.
    #[serde(default)]
    loop_base64: Vec<String>,
    from_seconds: f64,
    to_seconds: f64,
}

/// The frame rate the app paints a moving overlay's loop at
/// (card-painter.ts DRAWING_LOOP_FPS).
const OVERLAY_LOOP_FPS: u32 = 25;
/// Far more than a loop has (40); a bound on what one overlay writes to disk.
const OVERLAY_LOOP_MAX_FRAMES: usize = 250;

/// One overlay as `clip_segment_args` wants it: its PNG on disk (with
/// `looped`, the `%03d` pattern of its loop's PNGs) and its window in
/// segment seconds.
struct OverlayInput<'a> {
    png: &'a str,
    looped: bool,
    from: f64,
    to: f64,
}

/// One piece of a clip segment's output timeline, cut by the app (shared
/// clip-timeline.ts): segment seconds [from, to) played at `speed` (1, 0.5
/// or 0.25), then its last frame held for `hold_seconds` with silent audio
/// (0 = none). Pieces cover the segment in order. An ease into or out of slow
/// motion (a highlight's) goes from `speed` to `speed_to`, the speed changing
/// evenly over its source seconds; `muted` drops the game's sound in a slow
/// stretch (faded over its eases).
#[derive(serde::Deserialize, Clone, Copy, Debug, Default)]
struct ClipPiece {
    from_seconds: f64,
    to_seconds: f64,
    speed: f64,
    #[serde(default)]
    speed_to: Option<f64>,
    hold_seconds: f64,
    #[serde(default)]
    muted: bool,
}

impl ClipPiece {
    fn end_speed(&self) -> f64 {
        self.speed_to.unwrap_or(self.speed)
    }

    fn slow(&self) -> bool {
        self.speed < 1.0 || self.end_speed() < 1.0
    }

    /// Output seconds at `u` source seconds into the piece: u/v, or for an ease ln(v(u)/v0)/k with
    /// v(u) = v0 + k·u (clip-timeline.ts pieceOutAt, the same formula).
    fn out_at(&self, u: f64) -> f64 {
        let l = self.to_seconds - self.from_seconds;
        let (v0, v1) = (self.speed, self.end_speed());
        if (v1 - v0).abs() < 1e-12 || l <= 0.0 {
            return u / v0;
        }
        let k = (v1 - v0) / l;
        ((v0 + k * u) / v0).ln() / k
    }

    /// How long the piece plays, before its hold.
    fn output(&self) -> f64 {
        self.out_at(self.to_seconds - self.from_seconds)
    }

    /// The piece's output time as an ffmpeg expression of `T` (seconds into its run), `off` the piece's start in the
    /// run's source time and `base` its start in the run's output.
    fn time_expr(&self, off: f64, base: f64) -> String {
        let l = self.to_seconds - self.from_seconds;
        let (v0, v1) = (self.speed, self.end_speed());
        if (v1 - v0).abs() < 1e-12 || l <= 0.0 {
            return format!("{base:.6}+(T-{off:.6})/{v0}");
        }
        let k = (v1 - v0) / l;
        format!("{base:.6}+log(({v0}+{k:.9}*(T-{off:.6}))/{v0})/{k:.9}")
    }
}

/// What the pieces render to: each piece's played length plus its hold.
fn pieces_output_duration(pieces: &[ClipPiece]) -> f64 {
    pieces.iter().map(|p| p.output() + p.hold_seconds).sum()
}

/// The app guarantees the pieces' shape; a piece that breaks it is a bug,
/// refused like a bad overlay window rather than rendered wrong.
fn validate_pieces(pieces: &[ClipPiece], duration: f64, segment: usize) -> Result<(), String> {
    const GAP: f64 = 0.002;
    for (i, p) in pieces.iter().enumerate() {
        let k = i + 1;
        if ![p.from_seconds, p.to_seconds, p.speed, p.hold_seconds].iter().all(|v| v.is_finite()) {
            return Err(format!("Piece {k} of segment {segment} has an invalid time"));
        }
        let known = |v: f64| [1.0, 0.5, 0.25].iter().any(|s: &f64| (v - s).abs() < 1e-9);
        if !known(p.speed) || !p.speed_to.is_none_or(|v| v.is_finite() && known(v)) {
            return Err(format!("Piece {k} of segment {segment} has an invalid speed"));
        }
        if p.hold_seconds != 0.0 && !(0.2..=15.0).contains(&p.hold_seconds) {
            return Err(format!("Piece {k} of segment {segment} has an invalid hold"));
        }
        if p.to_seconds - p.from_seconds < 0.05 - 1e-9 {
            return Err(format!("Piece {k} of segment {segment} is too short"));
        }
    }
    if let (Some(first), Some(last)) = (pieces.first(), pieces.last()) {
        let off = |d: f64| d.abs() > GAP + 1e-9;
        let gap = pieces.windows(2).any(|w| off(w[1].from_seconds - w[0].to_seconds));
        if off(first.from_seconds) || off(last.to_seconds - duration) || gap {
            return Err(format!("The pieces of segment {segment} don't cover the clip"));
        }
    }
    Ok(())
}

#[derive(serde::Deserialize, Clone, Copy)]
struct CropKf {
    t: f64,
    cx: f64,
}

/// A stretch of a clip zoomed in on a point: segment-relative seconds, how much larger, and the point as 0..1 of
/// the visible picture (packages/shared/lib/highlight-zoom.ts, which the preview draws with the same numbers).
#[derive(serde::Deserialize, Clone, Copy, Debug, PartialEq, Default)]
struct ZoomKf {
    from: f64,
    to: f64,
    scale: f64,
    x: f64,
    y: f64,
    /// Starts on the segment's first frame: already in, no ease in (highlight-zoom.ts heldZooms).
    #[serde(default, rename = "holdIn")]
    hold_in: bool,
    /// Runs to the segment's last frame: stays in to the cut, no ease out.
    #[serde(default, rename = "holdOut")]
    hold_out: bool,
}

/// The same in and out as highlight-zoom.ts: a smoothstep over ZOOM_EASE (half the zoom when it's shorter, all of
/// it when one end is held), and no ease at a held end.
const ZOOM_EASE: f64 = 0.35;

/// The filter that zooms a `w`×`h` picture: on each frame inside a zoom, the part of the picture the zoom fills
/// (its point as near the middle as the picture allows, highlight-zoom.ts's zoomOffset) stretched to the whole
/// frame by `perspective`, to a fraction of a pixel, the frame's size unchanged; off outside the zooms. None without a
/// zoom (the argv stays as it always was).
///
/// Not `scale=…:eval=frame` + `crop`: crop reads its input's width once, when the zoom is still 1×, so it never moves
/// its window off the top-left corner (measured, export_zoom_lands_where_the_preview_shows_it). `perspective` has no
/// `t`: its clock is the frame count over the export's rate, exact after the segment's `fps`.
fn build_zoom_filter(zooms: &[ZoomKf], w: u32, h: u32, rate: &str) -> Option<String> {
    let mut zs: Vec<ZoomKf> = zooms
        .iter()
        .copied()
        .filter(|z| z.from.is_finite() && z.to.is_finite() && z.to > z.from && z.scale.is_finite() && z.scale > 1.0)
        .collect();
    if zs.is_empty() {
        return None;
    }
    zs.sort_by(|a, b| a.from.total_cmp(&b.from));
    zs.truncate(16);
    let t = format!("(in/({rate}))");
    // Innermost: no zoom (1×, the middle).
    let mut z_expr = "1".to_string();
    let mut x_expr = "0.5".to_string();
    let mut y_expr = "0.5".to_string();
    for z in zs.iter().rev() {
        let eases = u8::from(!z.hold_in) + u8::from(!z.hold_out);
        let d = ZOOM_EASE.min((z.to - z.from) / f64::from(eases.max(1))).max(0.001);
        let ein = format!("clip(({t}-{:.3})/{d:.3}\\,0\\,1)", z.from);
        let eout = format!("clip(({:.3}-{t})/{d:.3}\\,0\\,1)", z.to);
        let k = match (z.hold_in, z.hold_out) {
            (true, true) => "1".to_string(),
            (true, false) => format!("{eout}*{eout}*(3-2*{eout})"),
            (false, true) => format!("{ein}*{ein}*(3-2*{ein})"),
            (false, false) => format!("min({ein}*{ein}*(3-2*{ein})\\,{eout}*{eout}*(3-2*{eout}))"),
        };
        let within = format!("between({t}\\,{:.3}\\,{:.3})", z.from, z.to);
        z_expr = format!("if({within}\\,1+{:.4}*{k}\\,{z_expr})", z.scale.min(3.0) - 1.0);
        x_expr = format!("if({within}\\,{:.4}\\,{x_expr})", z.x.clamp(0.0, 1.0));
        y_expr = format!("if({within}\\,{:.4}\\,{y_expr})", z.y.clamp(0.0, 1.0));
    }
    // ld(0) is the zoom, kept by st() for the rest of each corner's expression.
    let z0 = format!("st(0\\,{z_expr})*0");
    let left = format!("{z0}+{w}*clip({x_expr}*ld(0)-0.5\\,0\\,ld(0)-1)/ld(0)");
    let right = format!("{left}+{w}/ld(0)");
    let top = format!("{z0}+{h}*clip({y_expr}*ld(0)-0.5\\,0\\,ld(0)-1)/ld(0)");
    let bottom = format!("{top}+{h}/ld(0)");
    let enable = zs
        .iter()
        .map(|z| format!("between(t\\,{:.3}\\,{:.3})", z.from, z.to))
        .collect::<Vec<_>>()
        .join("+");
    Some(format!(
        "perspective=x0={left}:y0={top}:x1={right}:y1={top}:x2={left}:y2={bottom}:x3={right}:y3={bottom}:interpolation=cubic:eval=frame:enable={enable}"
    ))
}

/// A filter longer than this goes to ffmpeg in a file instead of on the command line, chars. Windows caps a whole
/// command line at 32,767 characters; a clip with many zooms (each repeats its sums in eight corner expressions) or
/// a long framing path can pass that, and ffmpeg then never starts (os error 206).
const FILTER_ARG_LIMIT: usize = 8_000;

/// `args` with every `-vf` or `-filter_complex` longer than `limit` written to `file` and read back by ffmpeg
/// (`-/vf file`, ffmpeg 7.1 and later; the bundled builds are 8). The graph's text is the same either way.
fn spill_long_filters(mut args: Vec<String>, file: &std::path::Path, limit: usize) -> std::io::Result<Vec<String>> {
    for k in 0..args.len().saturating_sub(1) {
        if (args[k] == "-vf" || args[k] == "-filter_complex") && args[k + 1].len() > limit {
            std::fs::write(file, &args[k + 1])?;
            args[k] = format!("-/{}", &args[k][1..]);
            args[k + 1] = file.to_string_lossy().into_owned();
            // One graph per segment: -vf and -filter_complex never come together.
            break;
        }
    }
    Ok(args)
}

/// Build the ffmpeg `crop` x-expression for a moving 9:16 window.
///
/// The crop filter re-evaluates `x` every output frame, so a piecewise-linear
/// `lerp` chain over `t` renders the whole pan in a single filter. The chain
/// produces the normalized window CENTER cx(t); the surrounding arithmetic
/// converts to a left-edge pixel offset, clamps the window inside the frame,
/// and forces an even offset (`2*trunc(../2)`) so yuv420p chroma alignment
/// can't add a one-pixel wobble as the parity flips mid-pan.
fn build_crop_x_expr(keyframes: &[CropKf]) -> String {
    let mut kfs: Vec<CropKf> = keyframes.to_vec();
    kfs.sort_by(|a, b| a.t.total_cmp(&b.t));
    // Collapse near-duplicate times (would divide by ~zero in lerp).
    kfs.dedup_by(|b, a| (b.t - a.t).abs() < 0.001);

    let cx_chain = match kfs.len() {
        0 => "0.5".to_string(),
        1 => format!("{:.4}", kfs[0].cx),
        _ => {
            // Innermost value = last keyframe's cx (held after the pan ends);
            // wrap backwards in if(lt(t,ti), lerp(...), rest).
            let mut expr = format!("{:.4}", kfs[kfs.len() - 1].cx);
            for i in (1..kfs.len()).rev() {
                let a = kfs[i - 1];
                let b = kfs[i];
                expr = format!(
                    "if(lt(t\\,{t1:.3})\\,lerp({c0:.4}\\,{c1:.4}\\,(t-{t0:.3})/{span:.3})\\,{rest})",
                    t1 = b.t,
                    c0 = a.cx,
                    c1 = b.cx,
                    t0 = a.t,
                    span = b.t - a.t,
                    rest = expr,
                );
            }
            expr
        }
    };
    format!("2*trunc(clip({cx_chain}*iw-ow/2\\,0\\,iw-ow)/2)")
}

const FONT_BYTES: &[u8] = include_bytes!("../resources/fonts/Roboto-Regular.ttf");

/// The brand wordmark (letterforms + cyan dot) pre-rendered to a 230x36
/// transparent PNG at ~70% opacity with a soft shadow — the same mark the
/// in-app player overlay shows. Regenerate from components/logo.tsx's
/// Wordmark SVG if the brand changes. Burned into exports by the final
/// concat pass when the watermark is enabled.
const WATERMARK_BYTES: &[u8] = include_bytes!("../resources/watermark.png");

fn render_watermark_png(path: &std::path::Path) -> Result<(), String> {
    std::fs::write(path, WATERMARK_BYTES)
        .map_err(|e| format!("Failed to write watermark: {e}"))
}

/// ffmpeg exits 0 even when `-ss` seeks past the source's end: it reads zero
/// packets and the MP4 muxer silently drops the empty tracks, leaving a valid
/// container with no streams that only blows up later — the concat pass dies
/// with a cryptic "matches no streams", or a shipped clip uploads unplayable.
/// A track-less MP4 is a few hundred bytes; any real segment (even a short
/// black text card) is tens of KB, so a size floor is a reliable stream check
/// without ffprobe (not in the sidecar build).
const MIN_RENDERED_OUTPUT_BYTES: u64 = 4096;

fn assert_rendered_output(path: &std::path::Path, what: &str) -> Result<(), String> {
    let size = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    if size < MIN_RENDERED_OUTPUT_BYTES {
        return Err(format!(
            "{what} rendered empty — its time range is probably outside the source video. \
             The video linked to this game may be the wrong file (open the game \
             and locate the right one), or its sync point may be off."
        ));
    }
    Ok(())
}

/// Error text for a failed ffmpeg start. Smart App Control or an App Control
/// for Business policy refuses an unsigned ffmpeg.exe with os error 4551
/// (code integrity) or 1260 (group policy), and the raw OS text ("An
/// Application Control policy has blocked this file") doesn't say what to do.
pub(crate) fn sidecar_error(e: tauri_plugin_shell::Error) -> String {
    match &e {
        tauri_plugin_shell::Error::Io(io) if matches!(io.raw_os_error(), Some(4551 | 1260)) => format!(
            "Windows blocked the video tool Scoutable uses (an app control policy on this \
             computer, os error {}). On a work or school computer, ask your IT department to \
             allow Scoutable. Otherwise update Scoutable from scoutable.se and try again.",
            io.raw_os_error().unwrap_or_default()
        ),
        _ => e.to_string(),
    }
}

/// ffmpeg argv that cuts one clip for Clip & Ship and scouting reports (the
/// public per-clip files phones play). `rate` is export_frame_rate's, from
/// the source: without it the released ffmpeg keeps a source's irregular
/// timestamps, and x264 then signals H.264 level 6.2, which iPhones refuse.
fn ship_clip_args(video_path: &str, start: f64, end: f64, rate: &str, out: &str) -> Vec<String> {
    let duration = (end - start).max(0.001);
    let fade_out_start = (duration - 0.25).max(0.0);
    [
        "-y",
        "-ss", &format!("{start:.3}"),
        "-to", &format!("{end:.3}"),
        "-i", video_path,
        "-vf", &format!(
            "setpts=PTS-STARTPTS,fps={rate},\
             scale=960:540:force_original_aspect_ratio=decrease,\
             pad=960:540:(ow-iw)/2:(oh-ih)/2:color=black,\
             fade=t=in:st=0:d=0.25,fade=t=out:st={fade_out_start:.3}:d=0.25"
        ),
        "-af", "asetpts=PTS-STARTPTS",
        "-c:v", "libx264",
        "-preset", "fast",
        "-crf", "28",
        "-c:a", "aac",
        "-b:a", "96k",
        out,
    ]
    .iter()
    .map(|s| s.to_string())
    .collect()
}

// ── export_playlist argument builders ────────────────────────────────────────
// Pure so the exact argv is unit-tested and the ignored end-to-end test can run
// it against the bundled ffmpeg.

/// The one constant frame rate (ffmpeg rate syntax) every segment of an export
/// is rendered at, taken from the first clip's source so 25/50/60 fps footage
/// keeps its motion. Mixing rates (text cards used to be a fixed 30 fps against
/// 29.97 fps game footage) made the concat pass variable-rate, and x264 then
/// signalled H.264 level 6.2, which iPhones refuse to play (GitHub #78).
fn export_frame_rate(probed: Option<f64>) -> String {
    let Some(fps) = probed.filter(|f| f.is_finite() && *f > 0.0) else {
        return "30".to_string();
    };
    // NTSC-family rates are exact rationals; "29.97" printed by ffmpeg is not.
    for (ntsc, exact) in [(23.976, "24000/1001"), (29.97, "30000/1001"), (59.94, "60000/1001")] {
        if (fps - ntsc).abs() < 0.01 {
            return exact.to_string();
        }
    }
    // Above 60 fps (slow-motion sources) adds file size, not watchable motion.
    format!("{}", fps.round().clamp(1.0, 60.0) as u32)
}

/// ffmpeg argv that renders one clip segment to `out`. `overlays` are
/// composited at the output size, after the geometry and before the fades,
/// so they fade with the clip; without any, the argv is the single-input
/// `-vf` form it always was. `pieces` (drawings' held frames, slow motion)
/// split the picture and the sound after the geometry, stretch, hold and
/// join them again in one graph, so every seam lands on a frame of the
/// export's rate and the sound stays in step; the overlays then count the
/// rendered segment's time.
#[cfg(test)]
#[allow(clippy::too_many_arguments)] // mirrors the segment's fields; the goldens call it positionally
fn clip_segment_args(
    video_path: &str,
    start: f64,
    end: f64,
    crop_keyframes: Option<&[CropKf]>,
    overlays: &[OverlayInput<'_>],
    pieces: &[ClipPiece],
    vertical: bool,
    rate: &str,
    out: &str,
) -> Vec<String> {
    clip_segment_args_with(video_path, start, end, crop_keyframes, overlays, pieces, vertical, rate, out, true)
}

/// clip_segment_args, with the 0.25 s fades in and out (`fades`) or hard cuts (a player highlight cuts on the action).
#[cfg(test)]
#[allow(clippy::too_many_arguments)]
fn clip_segment_args_with(
    video_path: &str,
    start: f64,
    end: f64,
    crop_keyframes: Option<&[CropKf]>,
    overlays: &[OverlayInput<'_>],
    pieces: &[ClipPiece],
    vertical: bool,
    rate: &str,
    out: &str,
    fades: bool,
) -> Vec<String> {
    clip_segment_args_full(video_path, start, end, crop_keyframes, overlays, pieces, vertical, rate, out, fades, SegmentAudio::default())
}

/// A clip's sound: its level, and whether the source has none (it then gets silence, as a card does, so the
/// final pass still finds a sound stream in every segment).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct SegmentAudio {
    volume: Option<f64>,
    silent: bool,
    /// Slowed sound drops in pitch like a slowed record (a highlight's), instead of keeping it (atempo).
    pitch_slow: bool,
}

impl SegmentAudio {
    /// `,volume=…` for a level other than as recorded; empty otherwise (the argv stays as it always was).
    fn volume_filter(&self) -> String {
        match self.volume {
            Some(v) if v.is_finite() && (v - 1.0).abs() > 1e-6 => format!(",volume={:.3}", v.clamp(0.0, 1.0)),
            _ => String::new(),
        }
    }
}

/// clip_segment_args_zoomed, with no zoom.
#[cfg(test)]
#[allow(clippy::too_many_arguments)]
fn clip_segment_args_full(
    video_path: &str,
    start: f64,
    end: f64,
    crop_keyframes: Option<&[CropKf]>,
    overlays: &[OverlayInput<'_>],
    pieces: &[ClipPiece],
    vertical: bool,
    rate: &str,
    out: &str,
    fades: bool,
    audio: SegmentAudio,
) -> Vec<String> {
    clip_segment_args_zoomed(video_path, start, end, crop_keyframes, overlays, pieces, vertical, rate, out, fades, audio, &[])
}

/// clip_segment_args_with, with the clip's sound level, a silent track for a source without sound, and its zooms
/// (applied to the picture as it will be seen, after the 9:16 crop or the 16:9 frame, before slow motion stretches it).
#[allow(clippy::too_many_arguments)]
fn clip_segment_args_zoomed(
    video_path: &str,
    start: f64,
    end: f64,
    crop_keyframes: Option<&[CropKf]>,
    overlays: &[OverlayInput<'_>],
    pieces: &[ClipPiece],
    vertical: bool,
    rate: &str,
    out: &str,
    fades: bool,
    audio: SegmentAudio,
    zooms: &[ZoomKf],
) -> Vec<String> {
    let with_fades = fades;
    let vol = audio.volume_filter();
    // The silent track is the input after the overlays, as long as the stretch of the source.
    let silence_input = overlays.len() + 1;
    let silence = |args: &mut Vec<String>| {
        if audio.silent {
            args.extend([
                "-f".into(), "lavfi".into(),
                "-t".into(), format!("{:.3}", (end - start).max(0.001)),
                "-i".into(), "anullsrc=channel_layout=stereo:sample_rate=44100".into(),
            ]);
        }
    };
    let audio_in = if audio.silent { format!("{silence_input}:a:0") } else { "0:a:0".to_string() };
    let duration = if pieces.is_empty() { (end - start).max(0.001) } else { pieces_output_duration(pieces).max(0.001) };
    let fade_out_start = (duration - 0.25).max(0.0);
    let base_geometry = if vertical {
        // Crop first (at native resolution), scale second. Window width comes
        // from expression vars (2*trunc(ih*9/32) = even-rounded ih*9/16), so no
        // probing is needed; min(iw,..) keeps narrow sources valid. x is
        // re-evaluated per frame — the whole pan is this one filter.
        let x_expr = build_crop_x_expr(crop_keyframes.unwrap_or(&[]));
        format!(
            "crop=w=min(iw\\,2*trunc(ih*9/32)):h=ih:x={x_expr}:y=0,\
             scale=1080:1920:flags=lanczos,setsar=1"
        )
    } else {
        LANDSCAPE_FRAME.to_string()
    };
    let (fw, fh) = if vertical { (1080, 1920) } else { (1280, 720) };
    let geometry = match build_zoom_filter(zooms, fw, fh, rate) {
        Some(zoom) => format!("{base_geometry},{zoom}"),
        None => base_geometry,
    };
    let fades = if with_fades {
        format!("fade=t=in:st=0:d=0.25,fade=t=out:st={fade_out_start:.3}:d=0.25")
    } else {
        "null".to_string()
    };

    let mut args: Vec<String> = vec![
        "-y".into(),
        "-ss".into(), format!("{start:.3}"),
        "-to".into(), format!("{end:.3}"),
        "-i".into(), video_path.to_string(),
    ];
    if overlays.is_empty() && pieces.is_empty() {
        silence(&mut args);
        if audio.silent {
            // Two inputs: name the picture and the silence.
            args.extend(["-map".into(), "0:v:0".into(), "-map".into(), audio_in.clone()]);
        }
        // fps= right after the timestamp reset: clips from sources with other rates
        // (a second game, a phone recording) join the export's rate too.
        args.extend(["-vf".into(), format!("setpts=PTS-STARTPTS,fps={rate},{geometry},{fades}")]);
    } else {
        // One extra input per overlay: a single frame that overlay's default
        // eof_action=repeat holds for the whole clip, as concat_args' watermark.
        // A loop starts with its window (a hair before, so the window's first
        // frame has it) and is repeated to the window's end, no further: an
        // endless input would keep the graph going after the clip.
        for ov in overlays {
            if ov.looped {
                args.extend([
                    "-stream_loop".into(), "-1".into(),
                    "-framerate".into(), OVERLAY_LOOP_FPS.to_string(),
                    "-itsoffset".into(), format!("{:.3}", (ov.from - 0.01).max(0.0)),
                    "-t".into(), format!("{:.3}", ov.to - ov.from + 0.1),
                ]);
            }
            args.extend(["-i".into(), ov.png.to_string()]);
        }
        silence(&mut args);
        // `t` counts from the segment's start: input-side -ss zeroes the
        // timestamps and setpts pins the first frame to 0, as the crop
        // keyframes already rely on.
        let mut graph = if pieces.is_empty() {
            format!("[0:v]setpts=PTS-STARTPTS,fps={rate},{geometry}[v0]")
        } else {
            pieces_graph_with(pieces, &geometry, rate, &audio_in, &vol, (fw, fh), audio.pitch_slow)
        };
        // From its start up to, not including, its end: two overlays that meet
        // on the same number leave no frame between them without either.
        for (k, ov) in overlays.iter().enumerate() {
            graph.push_str(&format!(
                ";[v{k}][{input}:v]overlay=0:0:enable=gte(t\\,{from:.3})*lt(t\\,{to:.3})[v{next}]",
                input = k + 1,
                from = ov.from,
                to = ov.to,
                next = k + 1,
            ));
        }
        graph.push_str(&format!(";[v{}]{fades}[outv]", overlays.len()));
        args.extend([
            "-filter_complex".into(), graph,
            // A -map switches automatic stream selection off: name the audio too.
            "-map".into(), "[outv]".into(),
            "-map".into(), if pieces.is_empty() { audio_in.clone() } else { "[outa]".into() },
        ]);
    }
    if pieces.is_empty() {
        // With pieces the sound comes out of the graph, and a stream from a
        // complex graph can't take -af as well.
        args.extend(["-af".into(), format!("asetpts=PTS-STARTPTS{vol}")]);
    }
    args.extend([
        "-c:v".into(), "libx264".into(),
        "-preset".into(), "fast".into(),
        "-crf".into(), "23".into(),
    ]);
    if vertical {
        // Upscaled crop must stay 4:2:0 — social platforms reject exotic
        // pixel formats. (16:9 path left byte-identical.)
        args.extend(["-pix_fmt".into(), "yuv420p".into()]);
    }
    args.extend([
        "-c:a".into(), "aac".into(),
        "-b:a".into(), "128k".into(),
        out.to_string(),
    ]);
    args
}

/// How many steps a slowed record's pitch takes through one ease.
const EASE_SOUND_SLICES: usize = 8;
/// The sound's rate while it's resampled for a slowed record.
const SOUND_RATE: f64 = 44100.0;
/// How long a muted slow stretch without an ease fades at that edge, seconds.
const MUTE_EDGE: f64 = 0.1;

/// The sound slowed to `speed`: deeper (a slowed record) or at its pitch (atempo, 0.5 at most per filter).
fn slowed_sound(speed: f64, pitch: bool) -> String {
    if (speed - 1.0).abs() < 1e-9 {
        return String::new();
    }
    if pitch {
        return format!(",aresample={r},asetrate={},aresample={r}", (SOUND_RATE * speed).round() as u32, r = SOUND_RATE as u32);
    }
    // The steps a playlist always had, then any other speed in factors of 0.5 and a remainder.
    if (speed - 0.5).abs() < 1e-9 {
        return ",atempo=0.5".into();
    }
    if (speed - 0.25).abs() < 1e-9 {
        return ",atempo=0.5,atempo=0.5".into();
    }
    let mut left = speed;
    let mut out = String::new();
    while left < 0.5 - 1e-9 {
        out.push_str(",atempo=0.5");
        left /= 0.5;
    }
    out.push_str(&format!(",atempo={left:.6}"));
    out
}

/// The head of a pieced clip's graph, up to `[v0]` (picture) and `[outa]`
/// (sound): the picture is split after the geometry (so the 9:16 crop's
/// time is the source's, and a pan doesn't move during a hold) into runs,
/// one per held frame (and the rest), each trimmed (an end is exclusive, so
/// seams meet exactly) and restarted at 0; the sound gets the same cuts.
/// concat lines each run's picture up with its sound.
///
/// A run without slow motion plays as cut, held by cloning its last frame.
/// A run with slow motion gets one time map (setpts, every piece's speed and
/// ease in one expression) and drawn in-between frames (minterpolate, at
/// 720 px high: the source's own size for game footage, and a fraction of the
/// cost at the export's size), then is scaled back and padded and trimmed to
/// its exact length. Its sound is slowed piece by piece: deeper like a slowed
/// record (`pitch_slow`, a highlight's; an ease in INTERP_SLICES steps), or
/// stretched at its pitch (atempo, 0.5 at most per filter); a muted slow
/// stretch fades out over its ease in and back over its ease out. The sound
/// comes from `audio_in` (a source's own, or silence) at a level (`vol`,
/// `,volume=…` or empty); `size` is the output's (the slowed picture is
/// scaled back to it).
fn pieces_graph_with(pieces: &[ClipPiece], geometry: &str, rate: &str, audio_in: &str, vol: &str, size: (u32, u32), pitch: bool) -> String {
    let n = pieces.len();
    // Runs of pieces: each ends at a held frame or the last piece.
    let mut runs: Vec<std::ops::Range<usize>> = Vec::new();
    let mut from = 0;
    for (k, p) in pieces.iter().enumerate() {
        if p.hold_seconds > 0.0 || k == n - 1 {
            runs.push(from..k + 1);
            from = k + 1;
        }
    }
    let m = runs.len();
    let labels = |prefix: &str, count: usize| (0..count).map(|k| format!("[{prefix}{k}]")).collect::<String>();
    // A trim from `a` to `b` (segment seconds), open at the segment's ends.
    let range = |a: f64, b: f64, first: bool, last: bool| -> Option<String> {
        match (first, last) {
            (true, true) => None,
            (true, false) => Some(format!("end={b:.3}")),
            (false, true) => Some(format!("start={a:.3}")),
            (false, false) => Some(format!("start={a:.3}:end={b:.3}")),
        }
    };
    let hold_of = |run: &std::ops::Range<usize>| pieces[run.end - 1].hold_seconds;

    let mut graph = format!("[0:v]setpts=PTS-STARTPTS,fps={rate},{geometry},split={m}{}", labels("s", m));
    for (r, run) in runs.iter().enumerate() {
        let ps = &pieces[run.clone()];
        let (a, b) = (ps[0].from_seconds, ps[ps.len() - 1].to_seconds);
        let trim = range(a, b, r == 0, r == m - 1).map(|x| format!("trim={x},")).unwrap_or_default();
        let hold = hold_of(run);
        let hold = if hold > 0.0 { format!(",tpad=stop_mode=clone:stop_duration={hold:.3}") } else { String::new() };
        let slow = if !ps.iter().any(ClipPiece::slow) {
            String::new()
        } else {
            // One time map for the run: each piece from where the one before ends.
            let mut base = 0.0;
            let mut parts: Vec<(f64, String)> = Vec::new();
            for p in ps {
                parts.push((p.to_seconds - a, p.time_expr(p.from_seconds - a, base)));
                base += p.output();
            }
            let mut expr = parts.last().map(|(_, e)| e.clone()).unwrap_or_default();
            for (end, e) in parts.iter().rev().skip(1) {
                expr = format!("if(lt(T\\,{end:.6})\\,{e}\\,{expr})");
            }
            let (w, h) = size;
            format!(
                ",setpts=({expr})/TB,scale=-2:720:flags=bicubic,\
                 minterpolate=fps={rate}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1,\
                 scale={w}:{h}:flags=lanczos,setsar=1,tpad=stop_mode=clone:stop_duration=0.5,trim=duration={base:.6}"
            )
        };
        graph.push_str(&format!(";[s{r}]{trim}setpts=PTS-STARTPTS{slow}{hold}[p{r}]"));
    }

    // The sound in parts: a piece each, an ease of a slowed record in EASE_SOUND_SLICES steps.
    struct Part {
        a: f64,
        b: f64,
        speed: f64,
        run: usize,
    }
    let mut parts: Vec<Part> = Vec::new();
    for (r, run) in runs.iter().enumerate() {
        for p in &pieces[run.clone()] {
            if pitch && p.speed_to.is_some() {
                let l = p.to_seconds - p.from_seconds;
                for i in 0..EASE_SOUND_SLICES {
                    let (u0, u1) = (l * i as f64 / EASE_SOUND_SLICES as f64, l * (i + 1) as f64 / EASE_SOUND_SLICES as f64);
                    let speed = (u1 - u0) / (p.out_at(u1) - p.out_at(u0)).max(1e-9);
                    parts.push(Part { a: p.from_seconds + u0, b: if i + 1 == EASE_SOUND_SLICES { p.to_seconds } else { p.from_seconds + u1 }, speed, run: r });
                }
            } else {
                // Stretched at its pitch, an ease keeps its average speed (its own length either way).
                let speed = (p.to_seconds - p.from_seconds) / p.output();
                parts.push(Part { a: p.from_seconds, b: p.to_seconds, speed, run: r });
            }
        }
    }
    let q = parts.len();
    graph.push_str(&format!(";[{audio_in}]asetpts=PTS-STARTPTS{vol},asplit={q}{}", labels("a", q)));
    let mut j = 0;
    for (r, run) in runs.iter().enumerate() {
        let ps = &pieces[run.clone()];
        let hold = hold_of(run);
        let pad = if hold > 0.0 { format!(",apad=pad_dur={hold:.3}") } else { String::new() };
        let mine: Vec<usize> = (j..q).take_while(|&k| parts[k].run == r).collect();
        j += mine.len();
        let first_seg = |k: usize| k == 0;
        let last_seg = |k: usize| k == q - 1;
        let chain = |k: usize| {
            let part = &parts[k];
            let trim = range(part.a, part.b, first_seg(k), last_seg(k)).map(|x| format!("atrim={x},")).unwrap_or_default();
            format!("{trim}asetpts=PTS-STARTPTS{}", slowed_sound(part.speed, pitch))
        };
        if !ps.iter().any(ClipPiece::slow) && mine.len() == 1 {
            // As cut: the graph a clip with only held frames always had.
            graph.push_str(&format!(";[a{}]{}{pad}[q{r}]", mine[0], chain(mine[0])));
            continue;
        }
        for &k in &mine {
            graph.push_str(&format!(";[a{k}]{}[b{k}]", chain(k)));
        }
        let length: f64 = ps.iter().map(ClipPiece::output).sum();
        let joined = if mine.len() == 1 {
            format!("[b{}]anull", mine[0])
        } else {
            format!("{}concat=n={}:v=0:a=1", mine.iter().map(|k| format!("[b{k}]")).collect::<String>(), mine.len())
        };
        let envelope = mute_envelope(ps).map(|e| format!(",volume='{e}':eval=frame")).unwrap_or_default();
        graph.push_str(&format!(";{joined}{envelope},apad=whole_dur={length:.6},atrim=duration={length:.6}{pad}[q{r}]"));
    }
    let pairs: String = (0..m).map(|r| format!("[p{r}][q{r}]")).collect();
    graph.push_str(&format!(";{pairs}concat=n={m}:v=1:a=1[v0][outa]"));
    graph
}

/// The sound's level through a run whose slow motion is muted, as a volume expression of `t` (seconds into the run):
/// down over an ease in, 0 while slow, up over an ease out; a muted stretch without an ease fades over MUTE_EDGE.
/// None when nothing in the run is muted.
fn mute_envelope(ps: &[ClipPiece]) -> Option<String> {
    if !ps.iter().any(|p| p.muted) {
        return None;
    }
    // (from, to, level at from, level at to) in run output seconds.
    let mut spans: Vec<(f64, f64, f64, f64)> = Vec::new();
    let mut at = 0.0;
    for (i, p) in ps.iter().enumerate() {
        let len = p.output();
        let (s, e) = (at, at + len);
        if !p.muted {
            spans.push((s, e, 1.0, 1.0));
        } else if p.speed_to.is_some() && p.end_speed() < p.speed {
            spans.push((s, e, 1.0, 0.0));
        } else if p.speed_to.is_some() {
            spans.push((s, e, 0.0, 1.0));
        } else {
            let eased_before = i > 0 && ps[i - 1].muted;
            let eased_after = i + 1 < ps.len() && ps[i + 1].muted;
            let edge = MUTE_EDGE.min(len / 3.0);
            let (s2, e2) = (if eased_before { s } else { s + edge }, if eased_after { e } else { e - edge });
            if s2 > s {
                spans.push((s, s2, 1.0, 0.0));
            }
            spans.push((s2, e2, 0.0, 0.0));
            if e2 < e {
                spans.push((e2, e, 0.0, 1.0));
            }
        }
        at = e + p.hold_seconds;
    }
    let level = |(s, e, l0, l1): (f64, f64, f64, f64)| {
        if (l0 - l1).abs() < 1e-9 {
            format!("{l0}")
        } else {
            format!("({l0}+({l1}-{l0})*(t-{s:.6})/{:.6})", (e - s).max(1e-6))
        }
    };
    let mut expr = String::from("1");
    for sp in spans.iter().rev() {
        expr = format!("if(lt(t\\,{:.6})\\,{}\\,{expr})", sp.1, level(*sp));
    }
    Some(expr)
}

/// ffmpeg argv that turns a rendered text-card PNG into a segment with silent audio.
#[cfg(test)]
fn text_card_args(png: &str, duration_seconds: f64, rate: &str, out: &str) -> Vec<String> {
    text_card_args_with(png, duration_seconds, rate, out, true)
}

/// text_card_args, with fades or hard cuts (see clip_segment_args_with).
fn text_card_args_with(png: &str, duration_seconds: f64, rate: &str, out: &str, fades: bool) -> Vec<String> {
    let fade_out_start = (duration_seconds - 0.25).max(0.0);
    let vf = if fades { format!("fade=t=in:st=0:d=0.25,fade=t=out:st={fade_out_start:.3}:d=0.25") } else { "null".to_string() };
    [
        "-y",
        "-framerate", rate,
        "-loop", "1",
        "-i", png,
        "-f", "lavfi",
        "-i", "anullsrc=channel_layout=stereo:sample_rate=44100",
        "-vf", &vf,
        "-af", "asetpts=PTS-STARTPTS",
        "-c:v", "libx264",
        "-preset", "fast",
        "-crf", "23",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac",
        "-b:a", "128k",
        "-t", &format!("{duration_seconds:.3}"),
        out,
    ]
    .iter()
    .map(|s| s.to_string())
    .collect()
}

/// ffmpeg argv for the final pass: concat filter over every segment (it
/// normalises timestamps and avoids A/V drift from input-side seeking), plus
/// the optional watermark overlay.
#[cfg(test)]
fn concat_args(
    inputs: &[String],
    watermark_png: Option<&str>,
    vertical: bool,
    rate: &str,
    out: &str,
) -> Vec<String> {
    concat_args_with(inputs, watermark_png, vertical, rate, out, None)
}

/// A song under the whole video: played from `start_seconds` into the file for `play_seconds` (the video's
/// length), at `volume`, faded in and out. The game's sound stays under it at its own level (the app lowers it
/// beforehand when asked).
#[derive(serde::Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct MusicTrack {
    path: String,
    start_seconds: f64,
    play_seconds: f64,
    volume: f64,
    fade_in_seconds: f64,
    fade_out_seconds: f64,
    /// Where in the video the song starts, seconds; 0 (from the first frame) when not sent.
    #[serde(default)]
    delay_seconds: f64,
}

const MUSIC_EXTENSIONS: [&str; 4] = ["mp3", "m4a", "aac", "wav"];

/// The song's file, a regular file with a sound extension, and its numbers in range.
fn check_music(m: &MusicTrack) -> Result<(), String> {
    let p = std::path::Path::new(&m.path);
    let ext_ok = p
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| MUSIC_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()));
    if !ext_ok || !p.is_file() {
        return Err("The music must be an MP3, M4A, AAC or WAV file on this computer.".into());
    }
    let nums = [m.start_seconds, m.play_seconds, m.volume, m.fade_in_seconds, m.fade_out_seconds, m.delay_seconds];
    if nums.iter().any(|v| !v.is_finite() || *v < 0.0) || m.play_seconds <= 0.0 || m.volume > 1.0 {
        return Err("The music's settings are out of range.".into());
    }
    Ok(())
}

/// concat_args, with a song mixed under the joined sound.
#[cfg(test)]
fn concat_args_with(
    inputs: &[String],
    watermark_png: Option<&str>,
    vertical: bool,
    rate: &str,
    out: &str,
    music: Option<&MusicTrack>,
) -> Vec<String> {
    concat_args_full(inputs, watermark_png, vertical, rate, out, music, false)
}

/// concat_args_with; `unmarked_tail` leaves the watermark off the last
/// segment (an end card that shows the brand itself): the others are joined
/// and marked, then the last is joined on, so the mark stops on its frame.
fn concat_args_full(
    inputs: &[String],
    watermark_png: Option<&str>,
    vertical: bool,
    rate: &str,
    out: &str,
    music: Option<&MusicTrack>,
    unmarked_tail: bool,
) -> Vec<String> {
    let n = inputs.len();
    let unmarked_tail = unmarked_tail && watermark_png.is_some() && n > 1;
    let mut args: Vec<String> = vec!["-y".to_string()];
    for p in inputs {
        args.push("-i".to_string());
        args.push(p.clone());
    }
    if let Some(wm) = watermark_png {
        args.push("-i".to_string());
        args.push(wm.to_string());
    }
    // The song is the last input, read from where it starts.
    let music_input = n + usize::from(watermark_png.is_some());
    if let Some(m) = music {
        args.extend(["-ss".to_string(), format!("{:.3}", m.start_seconds), "-i".to_string(), m.path.clone()]);
    }
    // With a song, the joined sound is mixed with it before it's the output's.
    let joined = if music.is_some() { "[ga]" } else { "[outa]" };
    let mut filter = String::new();
    let marked = if unmarked_tail { n - 1 } else { n };
    for i in 0..marked {
        filter.push_str(&format!("[{i}:v:0][{i}:a:0]"));
    }
    if watermark_png.is_some() {
        // Vertical: bottom-center, lifted 700px — TikTok/Reels UI covers the
        // bottom ~35% and the right edge, where the 16:9 position would hide.
        let overlay_pos = if vertical { "(W-w)/2:H-h-700" } else { "W-w-24:H-h-48" };
        if unmarked_tail {
            let last = n - 1;
            filter.push_str(&format!(
                "concat=n={marked}:v=1:a=1[cv][ca];[cv][{n}:v]overlay={overlay_pos}[mv];\
                 [mv][ca][{last}:v:0][{last}:a:0]concat=n=2:v=1:a=1[outv]{joined}"
            ));
        } else {
            filter.push_str(&format!(
                "concat=n={n}:v=1:a=1[cv]{joined};[cv][{n}:v]overlay={overlay_pos}[outv]"
            ));
        }
    } else {
        filter.push_str(&format!("concat=n={n}:v=1:a=1[outv]{joined}"));
    }
    if let Some(m) = music {
        let p = m.play_seconds;
        let mut song = format!(
            ";[{music_input}:a:0]atrim=duration={p:.3},asetpts=PTS-STARTPTS,aresample=44100,aformat=channel_layouts=stereo,volume={:.3}",
            m.volume.clamp(0.0, 1.0)
        );
        if m.fade_in_seconds > 0.0 {
            song.push_str(&format!(",afade=t=in:st=0:d={:.3}", m.fade_in_seconds.min(p)));
        }
        if m.fade_out_seconds > 0.0 {
            let d = m.fade_out_seconds.min(p);
            song.push_str(&format!(",afade=t=out:st={:.3}:d={d:.3}", (p - d).max(0.0)));
        }
        // A song put later in the video starts after that much silence.
        if m.delay_seconds > 0.0 {
            song.push_str(&format!(",adelay=delays={}:all=1", (m.delay_seconds * 1000.0).round() as u64));
        }
        // A song shorter than the video ends in silence; amix keeps the video's length (duration=first).
        song.push_str(",apad[mu];[ga]aresample=44100,aformat=channel_layouts=stereo[gs];[gs][mu]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[outa]");
        filter.push_str(&song);
    }
    args.extend([
        "-filter_complex".to_string(), filter,
        "-map".to_string(), "[outv]".to_string(),
        "-map".to_string(), "[outa]".to_string(),
        "-c:v".to_string(), "libx264".to_string(),
        "-preset".to_string(), "fast".to_string(),
        "-crf".to_string(), "23".to_string(),
        "-c:a".to_string(), "aac".to_string(),
        "-b:a".to_string(), "128k".to_string(),
        // Constant output rate even if a segment slipped through at another
        // rate: the encoder's level follows from it (see export_frame_rate).
        "-r".to_string(), rate.to_string(),
        out.to_string(),
    ]);
    args
}

/// Progress notification for the export UI. `id` echoes the caller's nonce so
/// a listener never consumes another export's events — a save-export and a
/// send-to-phone render can run concurrently, both through this command.
#[derive(Clone, serde::Serialize)]
struct ExportProgressEvent<'a> {
    id: &'a str,
    /// "clips" while segments render one by one, then "stitching" for the
    /// final whole-timeline concat re-encode.
    phase: &'a str,
    done: usize,
    total: usize,
}

/// Best-effort: progress must never fail an export, so emit errors only log.
fn emit_export_progress(
    app: &tauri::AppHandle,
    id: &Option<String>,
    phase: &'static str,
    done: usize,
    total: usize,
) {
    use tauri::Emitter;
    let Some(id) = id else { return };
    if let Err(e) = app.emit_to("main", "export-progress", ExportProgressEvent { id, phase, done, total }) {
        eprintln!("[export] failed to emit progress ({phase} {done}/{total}): {e}");
    }
}

/// What a finished ffmpeg run reports.
struct FfmpegRun {
    success: bool,
    /// Lines joined with "\n", as the shell plugin's `output()` collects them.
    stderr: String,
}

/// Runs the ffmpeg sidecar to completion. Within an export the process is
/// registered with the job, so stopping the export kills it mid-render; a
/// stopped job ends in `Err(EXPORT_CANCELLED)`, before or after the run.
async fn run_ffmpeg(app: &tauri::AppHandle, args: &[String], job: Option<&JobHandle>) -> Result<FfmpegRun, String> {
    use tauri_plugin_shell::process::CommandEvent;
    use tauri_plugin_shell::ShellExt;

    if job.is_some_and(|j| j.is_cancelled()) {
        return Err(EXPORT_CANCELLED.into());
    }
    let (mut rx, child) = app
        .shell()
        .sidecar("ffmpeg")
        .map_err(sidecar_error)?
        .args(args)
        .spawn()
        .map_err(sidecar_error)?;
    // Outside a job nobody can stop it; holding the child keeps the same
    // lifetime output() gives it.
    let _unmanaged = match job {
        Some(job) => {
            job.attach(Box::new(child));
            None
        }
        None => Some(child),
    };

    let mut code = None;
    let mut stderr = Vec::new();
    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Terminated(payload) => code = payload.code,
            CommandEvent::Stderr(line) => {
                stderr.extend(line);
                stderr.push(b'\n');
            }
            _ => {}
        }
    }
    if let Some(job) = job {
        job.detach();
        if job.is_cancelled() {
            return Err(EXPORT_CANCELLED.into());
        }
    }
    Ok(FfmpegRun { success: code == Some(0), stderr: String::from_utf8_lossy(&stderr).into_owned() })
}

/// Stops a running export (Save to computer, Send to phone, or a clip being
/// cut for sharing): kills its ffmpeg process and makes the export return
/// `export_cancelled`. False when nothing with that id is running.
#[tauri::command]
fn cancel_export(jobs: tauri::State<'_, Arc<ExportJobs>>, id: String) -> bool {
    jobs.cancel(&id)
}

/// Stops every running export and cut and deletes their files, as quitting
/// does, and refuses new ones until `resume_exports`. The update card calls
/// it right before installing: on Windows the updater plugin ends the process
/// with `std::process::exit`, which never reaches `RunEvent::Exit`, and an
/// ffmpeg.exe left running would lock the file the installer has to replace.
#[tauri::command]
fn stop_all_exports(jobs: tauri::State<'_, Arc<ExportJobs>>) {
    jobs.close();
}

/// Exports run again after `stop_all_exports` (the install failed).
#[tauri::command]
fn resume_exports(jobs: tauri::State<'_, Arc<ExportJobs>>) {
    jobs.reopen();
}

#[tauri::command]
#[allow(clippy::too_many_arguments)] // a Tauri command: its arguments are the webview's named fields
async fn export_playlist(
    app: tauri::AppHandle,
    segments: Vec<ExportSegment>,
    output_path: String,
    watermark: bool,
    vertical: Option<bool>,
    progress_id: Option<String>,
    hard_cuts: Option<bool>,
    music: Option<MusicTrack>,
) -> Result<(), String> {
    use tauri::Manager;
    let fades = !hard_cuts.unwrap_or(false);
    if let Some(m) = &music {
        check_music(m)?;
    }

    if segments.is_empty() {
        return Err("No segments to export".into());
    }
    // The progress id doubles as the job id `cancel_export` stops it by.
    let jobs = app.state::<Arc<ExportJobs>>().inner().clone();
    let job = progress_id.as_deref().map(|id| ExportJobs::begin(&jobs, id));
    let job = job.as_ref();
    // 9:16 social export: crop a (possibly moving) window at source
    // resolution, then scale to 1080x1920. The concat filter requires every
    // segment to share one WxH, so the whole export is either 16:9 or 9:16.
    let vertical = vertical.unwrap_or(false);
    // One constant rate for every segment, from the first clip's source.
    let first_clip = segments.iter().find_map(|s| match s {
        ExportSegment::Clip { video_path, .. } => Some(video_path.as_str()),
        ExportSegment::Text { .. } | ExportSegment::Image { .. } => None,
    });
    let probed_fps = match first_clip {
        Some(path) => video_frames::probe_fps(&app, path).await,
        None => None,
    };
    let rate = export_frame_rate(probed_fps);

    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();

    // Every file made along the way goes when this function returns, however
    // it returns (finished, failed part-way, or stopped), or when the app quits.
    let mut temp = TempFiles::new(job);
    let mut segment_files: Vec<std::path::PathBuf> = Vec::new();
    let mut has_audio: std::collections::HashMap<String, bool> = std::collections::HashMap::new();

    emit_export_progress(&app, &progress_id, "clips", 0, segments.len());

    // Encode each segment to a temp MP4 with fade-in/fade-out.
    for (i, segment) in segments.iter().enumerate() {
        if job.is_some_and(|j| j.is_cancelled()) {
            return Err(EXPORT_CANCELLED.into());
        }
        let temp_path = temp.track(std::env::temp_dir().join(format!("sc_seg_{}_{}.mp4", timestamp, i)));

        let status = match segment {
            ExportSegment::Clip { video_path, start, end, crop_keyframes, overlays, pieces, volume, zooms, pitch_slow } => {
                validate_pieces(pieces, end - start, i + 1)?;
                // A source without a sound stream gets silence; each file is asked once.
                let silent = match has_audio.get(video_path) {
                    Some(h) => !*h,
                    None => {
                        let h = video_frames::probe_has_audio(&app, video_path).await;
                        has_audio.insert(video_path.clone(), h);
                        !h
                    }
                };
                // Each overlay's PNG goes to disk first, so a bad one fails
                // with its own message before ffmpeg runs.
                let mut overlay_files: Vec<(std::path::PathBuf, bool, f64, f64)> = Vec::with_capacity(overlays.len());
                let mut written: Vec<std::path::PathBuf> = Vec::new();
                for (k, ov) in overlays.iter().enumerate() {
                    if !(ov.from_seconds.is_finite() && ov.to_seconds.is_finite() && ov.from_seconds <= ov.to_seconds) {
                        return Err(format!("Overlay {} of segment {} has an invalid time window", k + 1, i + 1));
                    }
                    if ov.loop_base64.len() > OVERLAY_LOOP_MAX_FRAMES {
                        return Err(format!("Overlay {} of segment {} has too many frames", k + 1, i + 1));
                    }
                    let looped = !ov.loop_base64.is_empty();
                    let name = format!("sc_ov_{}_{}_{}", timestamp, i, k);
                    let frames = if looped { ov.loop_base64.as_slice() } else { std::slice::from_ref(&ov.png_base64) };
                    for (n, png) in frames.iter().enumerate() {
                        let bytes = decode_card_png(png, vertical)
                            .map_err(|e| format!("Overlay {} of segment {}: {e}", k + 1, i + 1))?;
                        let file = if looped { format!("{name}_{n:03}.png") } else { format!("{name}.png") };
                        let png_path = temp.track(std::env::temp_dir().join(file));
                        std::fs::write(&png_path, &bytes)
                            .map_err(|e| format!("Failed to save overlay frame: {e}"))?;
                        written.push(png_path);
                    }
                    let input = std::env::temp_dir().join(if looped { format!("{name}_%03d.png") } else { format!("{name}.png") });
                    overlay_files.push((input, looped, ov.from_seconds, ov.to_seconds));
                }
                let overlay_inputs: Vec<OverlayInput<'_>> = overlay_files
                    .iter()
                    .map(|(path, looped, from, to)| OverlayInput { png: path.to_str().unwrap(), looped: *looped, from: *from, to: *to })
                    .collect();
                let args = clip_segment_args_zoomed(
                    video_path,
                    *start,
                    *end,
                    crop_keyframes.as_deref(),
                    &overlay_inputs,
                    pieces,
                    vertical,
                    &rate,
                    temp_path.to_str().unwrap(),
                    fades,
                    SegmentAudio { volume: *volume, silent, pitch_slow: *pitch_slow },
                    zooms,
                );
                let graph_path = temp.track(std::env::temp_dir().join(format!("sc_graph_{}_{}.txt", timestamp, i)));
                let args = spill_long_filters(args, &graph_path, FILTER_ARG_LIMIT)
                    .map_err(|e| format!("Couldn't write the video's filter: {e}"))?;

                let result = run_ffmpeg(&app, &args, job).await;
                for path in &written {
                    let _ = std::fs::remove_file(path);
                }
                result?
            }
            ExportSegment::Text { text, duration_seconds } => {
                use ab_glyph::{FontArc, PxScale};
                use image::{ImageBuffer, Rgba};
                use imageproc::drawing::{draw_text_mut, text_size};

                let font = FontArc::try_from_slice(FONT_BYTES)
                    .map_err(|e| format!("Failed to load font: {e}"))?;

                // Raster dims must match the clip segments' output exactly or
                // the concat filter fails (same-WxH invariant).
                let (card_w, card_h) = if vertical { (1080i32, 1920i32) } else { (1280i32, 720i32) };
                let scale = PxScale::from(72.0);
                let max_w = card_w - if vertical { 120 } else { 80 }; // side padding

                // Word-wrap: greedily fill lines up to max_w
                let mut lines: Vec<String> = Vec::new();
                let mut current = String::new();
                for word in text.split_whitespace() {
                    let candidate = if current.is_empty() {
                        word.to_string()
                    } else {
                        format!("{current} {word}")
                    };
                    let (cw, _) = text_size(scale, &font, &candidate);
                    if cw as i32 > max_w && !current.is_empty() {
                        lines.push(current.clone());
                        current = word.to_string();
                    } else {
                        current = candidate;
                    }
                }
                if !current.is_empty() {
                    lines.push(current);
                }

                let (_, line_h) = text_size(scale, &font, "Ag");
                let line_step = (line_h as f32 * 1.3) as i32;
                let total_h = lines.len() as i32 * line_step;
                let start_y = ((card_h - total_h) / 2).max(0);

                let mut img: ImageBuffer<Rgba<u8>, Vec<u8>> =
                    ImageBuffer::from_pixel(card_w as u32, card_h as u32, Rgba([0, 0, 0, 255]));
                for (li, line) in lines.iter().enumerate() {
                    let (lw, _) = text_size(scale, &font, line);
                    let x = ((card_w - lw as i32) / 2).max(0);
                    let y = start_y + li as i32 * line_step;
                    draw_text_mut(&mut img, Rgba([255, 255, 255, 255]), x, y, scale, &font, line);
                }

                let png_path = temp.track(std::env::temp_dir().join(format!("sc_text_{}_{}.png", timestamp, i)));
                img.save(&png_path)
                    .map_err(|e| format!("Failed to save text frame: {e}"))?;

                let args = text_card_args_with(
                    png_path.to_str().unwrap(),
                    *duration_seconds,
                    &rate,
                    temp_path.to_str().unwrap(),
                    fades,
                );

                let result = run_ffmpeg(&app, &args, job).await;
                let _ = std::fs::remove_file(&png_path);
                result?
            }
            ExportSegment::Image { png_base64, duration_seconds, .. } => {
                let bytes = decode_card_png(png_base64, vertical)?;
                let png_path = temp.track(std::env::temp_dir().join(format!("sc_card_{}_{}.png", timestamp, i)));
                std::fs::write(&png_path, &bytes)
                    .map_err(|e| format!("Failed to save card frame: {e}"))?;

                let args = text_card_args_with(
                    png_path.to_str().unwrap(),
                    *duration_seconds,
                    &rate,
                    temp_path.to_str().unwrap(),
                    fades,
                );

                let result = run_ffmpeg(&app, &args, job).await;
                let _ = std::fs::remove_file(&png_path);
                result?
            }
        };

        if !status.success {
            return Err(status.stderr);
        }
        assert_rendered_output(&temp_path, &format!("Segment {} of {}", i + 1, segments.len()))?;

        segment_files.push(temp_path);
        emit_export_progress(&app, &progress_id, "clips", i + 1, segments.len());
    }

    emit_export_progress(&app, &progress_id, "stitching", segments.len(), segments.len());

    // Watermark rides as one extra input overlaid after the concat — every
    // segment is already normalized to 1280x720 there, so one steady mark
    // covers the whole timeline (and the poster frame inherits it).
    // Best-effort: a failed raster must never lose a finished render.
    let watermark_png = temp.track(std::env::temp_dir().join(format!("sc_wm_{timestamp}.png")));
    let with_watermark = watermark && render_watermark_png(&watermark_png).is_ok();
    let inputs: Vec<String> = segment_files.iter().map(|p| p.to_str().unwrap().to_string()).collect();
    // The final pass writes beside the target and is moved into place only
    // when it succeeds: a stopped or failed export never touches the chosen
    // file (ffmpeg -y would truncate an existing one at once).
    let target = std::path::PathBuf::from(&output_path);
    let partial = temp.track(partial_output_path(&target));
    let unmarked_tail = matches!(segments.last(), Some(ExportSegment::Image { unmarked: true, .. }));
    let concat_args = concat_args_full(
        &inputs,
        with_watermark.then(|| watermark_png.to_str().unwrap()),
        vertical,
        &rate,
        partial.to_str().ok_or("Output path is not valid UTF-8")?,
        music.as_ref(),
        unmarked_tail,
    );
    let result = run_ffmpeg(&app, &concat_args, job).await?;
    if !result.success {
        return Err(result.stderr);
    }
    std::fs::rename(&partial, &target).map_err(|e| format!("Couldn't save the video: {e}"))?;
    app.state::<ExportedFiles>().remember(&target);
    Ok(())
}

#[tauri::command]
async fn export_clip_for_ship(
    app: tauri::AppHandle,
    video_path: String,
    start: f64,
    end: f64,
    output_path: String,
    job_id: Option<String>,
) -> Result<(), String> {
    use tauri::Manager;
    let jobs = app.state::<Arc<ExportJobs>>().inner().clone();
    let job = job_id.as_deref().map(|id| ExportJobs::begin(&jobs, id));
    if let Some(job) = &job {
        job.own(std::path::Path::new(&output_path));
    }
    let rate = export_frame_rate(video_frames::probe_fps(&app, &video_path).await);
    let args = ship_clip_args(&video_path, start, end, &rate, &output_path);
    let outcome = match run_ffmpeg(&app, &args, job.as_ref()).await {
        Ok(result) if result.success => assert_rendered_output(std::path::Path::new(&output_path), "This clip"),
        Ok(result) => Err(result.stderr),
        Err(e) => Err(e),
    };
    if outcome.is_err() {
        // A stopped or failed cut leaves no half-written file behind.
        let _ = std::fs::remove_file(&output_path);
    }
    outcome
}

/// Extract a single poster frame (JPEG) from a rendered highlight video.
/// Seeks past the 0.25s fade-in first; retries at t=0 for videos shorter
/// than the seek offset. Both paths are confined to the temp dir — the
/// input is the MP4 the app just rendered there, the output sits beside it.
#[tauri::command]
async fn extract_poster_frame(
    app: tauri::AppHandle,
    exported: tauri::State<'_, ExportedFiles>,
    video_path: String,
    output_path: String,
) -> Result<(), String> {
    use tauri_plugin_shell::ShellExt;
    let video = resolve_readable(&video_path, &std::env::temp_dir(), &exported.snapshot())
        .map_err(|e| format!("extract_poster_frame: {e}"))?;
    // The output file doesn't exist yet, so canonicalize its parent instead.
    let out = std::path::Path::new(&output_path);
    let file_name = out
        .file_name()
        .ok_or("extract_poster_frame: output has no file name")?
        .to_owned();
    let parent = out
        .parent()
        .ok_or("extract_poster_frame: output has no parent")?
        .to_string_lossy()
        .to_string();
    let output = resolve_within(&parent, &std::env::temp_dir())
        .map_err(|e| format!("extract_poster_frame: {e}"))?
        .join(file_name);

    let video_arg = video.to_string_lossy().to_string();
    let output_arg = output.to_string_lossy().to_string();
    let mut last_err = String::from("no frame extracted");
    for seek in ["0.6", "0"] {
        let result = app
            .shell()
            .sidecar("ffmpeg")
            .map_err(|e| e.to_string())?
            .args([
                "-y",
                "-ss", seek,
                "-i", &video_arg,
                "-frames:v", "1",
                "-q:v", "3",
                &output_arg,
            ])
            .output()
            .await
            .map_err(sidecar_error)?;
        // ffmpeg can exit 0 without producing a frame when -ss is past EOF,
        // so an empty or missing output means "try again", not success.
        let produced = std::fs::metadata(&output).map(|m| m.len() > 0).unwrap_or(false);
        if result.status.success() && produced {
            return Ok(());
        }
        last_err = String::from_utf8_lossy(&result.stderr).to_string();
    }
    Err(format!("extract_poster_frame: {last_err}"))
}

/// Where a file about to be written goes: the output's parent must be inside
/// `dir` (the file doesn't exist yet, so its parent is what gets resolved).
fn resolve_output_within(output_path: &str, dir: &std::path::Path, who: &str) -> Result<std::path::PathBuf, String> {
    let out = std::path::Path::new(output_path);
    let file_name = out
        .file_name()
        .ok_or_else(|| format!("{who}: output has no file name"))?
        .to_owned();
    let parent = out
        .parent()
        .ok_or_else(|| format!("{who}: output has no parent"))?
        .to_string_lossy()
        .to_string();
    Ok(resolve_within(&parent, dir)
        .map_err(|e| format!("{who}: {e}"))?
        .join(file_name))
}

/// The 16:9 frame every landscape export draws on: the source fitted into
/// 1280×720, with black bars where its shape differs. Overlays (a note, a
/// drawing) are 1280×720 PNGs over this frame.
const LANDSCAPE_FRAME: &str = "scale=1280:720:force_original_aspect_ratio=decrease,\
                               pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=black";

/// ffmpeg's arguments for a clip's poster: one frame at `seek`, 640 px wide.
/// With a drawing (a 1280×720 PNG, an export overlay), the frame is first
/// fitted to the export's frame, the drawing laid over it and the whole
/// scaled to 640×360, so the poster shows what the export shows there.
fn clip_poster_args(seek: f64, video: &str, overlay_png: Option<&str>, out: &str) -> Vec<String> {
    let mut args: Vec<String> = vec!["-y".into(), "-ss".into(), format!("{seek:.3}"), "-i".into(), video.into()];
    match overlay_png {
        None => args.extend(["-frames:v", "1", "-vf", "scale=640:-2"].map(String::from)),
        Some(png) => args.extend([
            "-i".into(),
            png.into(),
            "-filter_complex".into(),
            format!("[0:v]{LANDSCAPE_FRAME}[b];[b][1:v]overlay=0:0,scale=640:360,setsar=1[out]"),
            "-map".into(),
            "[out]".into(),
            "-frames:v".into(),
            "1".into(),
        ]),
    }
    args.extend(["-q:v".into(), "4".into(), out.into()]);
    args
}

/// One frame of the coach's own game video at `at_seconds`, as a 640 px JPEG:
/// the poster of a clip in a scouting report (a video doesn't print, its
/// poster does). The input is a real file or a cloud game's signed https URL
/// (`poster_video_arg`); the output must be inside the temp
/// dir, like every file this app writes for upload. If the second asked for is
/// past the end, an earlier one is tried, so a clip near the end still gets one.
///
/// With `overlay_png_base64` (a drawing painted at the export's 1280×720),
/// the drawing is burned into that frame: the poster of a clip the coach drew
/// on is the drawn frame, which is what the report's PDF prints. Only that
/// exact second will do then; the app falls back to a plain poster.
/// What ffmpeg reads for a poster: a cloud game's signed copy (an https URL, as
/// grab_frames and the exports take it), or a file, resolved first so no other
/// URL or protocol reaches ffmpeg.
fn poster_video_arg(video_path: &str) -> Result<String, String> {
    if video_path.starts_with("https://") {
        return Ok(video_path.to_string());
    }
    let video = std::path::Path::new(video_path)
        .canonicalize()
        .map_err(|e| format!("extract_clip_poster: cannot resolve video: {e}"))?;
    if !video.is_file() {
        return Err("extract_clip_poster: video is not a file".into());
    }
    Ok(video.to_string_lossy().to_string())
}

#[tauri::command]
async fn extract_clip_poster(
    app: tauri::AppHandle,
    video_path: String,
    at_seconds: f64,
    output_path: String,
    overlay_png_base64: Option<String>,
) -> Result<(), String> {
    use tauri_plugin_shell::ShellExt;
    if !at_seconds.is_finite() || at_seconds < 0.0 {
        return Err("extract_clip_poster: bad time".into());
    }
    let video_arg = poster_video_arg(&video_path)?;
    let output = resolve_output_within(&output_path, &std::env::temp_dir(), "extract_clip_poster")?;

    let output_arg = output.to_string_lossy().to_string();

    // The drawing goes to disk next to the output (inside the temp dir), and
    // is removed whatever happens.
    let overlay = match overlay_png_base64 {
        Some(b64) => {
            let bytes = decode_card_png(&b64, false).map_err(|e| format!("extract_clip_poster: {e}"))?;
            let path = output.with_extension("drawing.png");
            std::fs::write(&path, &bytes).map_err(|e| format!("extract_clip_poster: cannot save the drawing: {e}"))?;
            Some(path)
        }
        None => None,
    };
    let overlay_arg = overlay.as_ref().map(|p| p.to_string_lossy().to_string());
    let seeks = if overlay.is_some() { vec![at_seconds] } else { vec![at_seconds, (at_seconds - 3.0).max(0.0)] };

    let result = async {
        let mut last_err = String::from("no frame extracted");
        for seek in seeks {
            let result = app
                .shell()
                .sidecar("ffmpeg")
                .map_err(|e| e.to_string())?
                .args(clip_poster_args(seek, &video_arg, overlay_arg.as_deref(), &output_arg))
                .output()
                .await
                .map_err(sidecar_error)?;
            // ffmpeg can exit 0 without producing a frame when -ss is past EOF.
            let produced = std::fs::metadata(&output).map(|m| m.len() > 0).unwrap_or(false);
            if result.status.success() && produced {
                return Ok(());
            }
            last_err = String::from_utf8_lossy(&result.stderr).to_string();
        }
        Err(format!("extract_clip_poster: {last_err}"))
    }
    .await;
    if let Some(path) = &overlay {
        let _ = std::fs::remove_file(path);
    }
    result
}

#[tauri::command]
async fn get_temp_dir() -> String {
    std::env::temp_dir().to_string_lossy().to_string()
}

#[derive(serde::Serialize)]
struct VideoFileEntry {
    path: String,
    file_name: String,
    size: u64,
}

const VIDEO_EXTENSIONS: [&str; 6] = ["mp4", "mov", "avi", "mkv", "webm", "m4v"];
const VIDEO_SCAN_MAX_DEPTH: usize = 5;
const VIDEO_SCAN_MAX_ENTRIES: usize = 5000;

fn collect_video_files(
    dir: &std::path::Path,
    depth: usize,
    out: &mut Vec<VideoFileEntry>,
) {
    if depth > VIDEO_SCAN_MAX_DEPTH || out.len() >= VIDEO_SCAN_MAX_ENTRIES {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        if out.len() >= VIDEO_SCAN_MAX_ENTRIES {
            return;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue; // hidden files and dirs
        }
        let path = entry.path();
        let Ok(file_type) = entry.file_type() else { continue };
        if file_type.is_dir() {
            collect_video_files(&path, depth + 1, out);
        } else if file_type.is_file() {
            let ext_matches = path
                .extension()
                .map(|e| {
                    let e = e.to_string_lossy().to_lowercase();
                    VIDEO_EXTENSIONS.contains(&e.as_str())
                })
                .unwrap_or(false);
            if ext_matches {
                let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                out.push(VideoFileEntry {
                    path: path.to_string_lossy().to_string(),
                    file_name: name,
                    size,
                });
            }
        }
        // Symlinks are skipped: following them risks cycles and scanning
        // outside the folder the user actually pointed at.
    }
}

/// Recursively list video files under a user-picked folder — feeds the
/// "Find missing videos" bulk-relink flow. Bounded (depth 5, 5000 entries,
/// hidden dirs skipped) so pointing at ~/ by accident stays cheap.
#[tauri::command]
async fn list_video_files(dir: String) -> Result<Vec<VideoFileEntry>, String> {
    let root = std::path::PathBuf::from(&dir);
    if !root.is_dir() {
        return Err("Not a folder".into());
    }
    let mut out = Vec::new();
    collect_video_files(&root, 0, &mut out);
    Ok(out)
}

/// Canonicalize `path` and require it to live inside `dir` (also
/// canonicalized — on macOS temp_dir() sits behind the /var -> /private/var
/// symlink). Rejects `..` traversal and symlink escapes, which a plain
/// Path::starts_with on the raw string does not.
fn resolve_within(path: &str, dir: &std::path::Path) -> Result<std::path::PathBuf, String> {
    let dir = dir
        .canonicalize()
        .map_err(|e| format!("cannot resolve base dir: {e}"))?;
    let p = std::path::Path::new(path)
        .canonicalize()
        .map_err(|e| format!("cannot resolve path: {e}"))?;
    if p.starts_with(&dir) {
        Ok(p)
    } else {
        Err("path is outside temp directory".into())
    }
}

/// The files this session's own exports wrote (`export_playlist`): Send to phone may upload a highlight the user
/// has just saved instead of rendering the same video again. Nothing else outside the temp dir can be read.
#[derive(Default)]
struct ExportedFiles(std::sync::Mutex<std::collections::HashSet<std::path::PathBuf>>);

impl ExportedFiles {
    fn remember(&self, path: &std::path::Path) {
        if let Ok(p) = path.canonicalize() {
            self.0.lock().unwrap_or_else(|e| e.into_inner()).insert(p);
        }
    }

    fn snapshot(&self) -> std::collections::HashSet<std::path::PathBuf> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }
}

/// A file inside `dir`, or one of `exported` (canonical paths).
fn resolve_readable(
    path: &str,
    dir: &std::path::Path,
    exported: &std::collections::HashSet<std::path::PathBuf>,
) -> Result<std::path::PathBuf, String> {
    match resolve_within(path, dir) {
        Ok(p) => Ok(p),
        Err(e) => {
            let p = std::path::Path::new(path).canonicalize().map_err(|_| e.clone())?;
            if exported.contains(&p) {
                Ok(p)
            } else {
                Err(e)
            }
        }
    }
}

#[tauri::command]
async fn delete_file(path: String) -> Result<(), String> {
    let p = resolve_within(&path, &std::env::temp_dir())
        .map_err(|e| format!("delete_file: {e}"))?;
    std::fs::remove_file(p).map_err(|e| e.to_string())
}

/// Read a whole file and return raw bytes over IPC. Used for R2 uploads —
/// fetch() against stream:// caps at CHUNK_SIZE per response and its
/// headers aren't reliably readable cross-origin, which once caused
/// silently truncated uploads. std::fs::read returns everything or errors.
/// Confined to the temp dir, where every caller's files were written
/// (clip-and-ship, highlight shares), and to the videos this session's own
/// exports saved (ExportedFiles: a highlight sent to the phone right after
/// it was saved); library video files go through stream:// instead.
#[tauri::command]
async fn read_file(exported: tauri::State<'_, ExportedFiles>, path: String) -> Result<tauri::ipc::Response, String> {
    let p = resolve_readable(&path, &std::env::temp_dir(), &exported.snapshot())
        .map_err(|e| format!("read_file: {e}"))?;
    let bytes = std::fs::read(p).map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Maximum bytes returned per request via the stream:// protocol.
/// Keeps memory usage bounded regardless of file size.
const CHUNK_SIZE: u64 = 4 * 1024 * 1024; // 4 MiB

/// Sentry DSN for the scoutable-desktop project. DSNs are public identifiers,
/// not secrets. Debug builds stay offline unless SENTRY_DSN_DESKTOP is
/// exported at compile time (for testing the reporting pipeline locally).
const SENTRY_DSN: &str =
    "https://537f3ffb87f438f92d805c43e47acab1@o4511984392994816.ingest.de.sentry.io/4511984462397520";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let dsn = option_env!("SENTRY_DSN_DESKTOP")
        .unwrap_or(if cfg!(debug_assertions) { "" } else { SENTRY_DSN });
    // ClientOptions is #[non_exhaustive]; fields must be set on a default().
    let mut sentry_options = sentry::ClientOptions::default();
    sentry_options.release = sentry::release_name!();
    sentry_options.environment = Some(
        option_env!("SCOUTABLE_ENV")
            .unwrap_or(if cfg!(debug_assertions) { "development" } else { "production" })
            .into(),
    );
    let sentry_client = sentry::init((dsn, sentry_options));

    tauri::Builder::default()
        // Must be the first plugin. On Windows (and Linux) a scoutable:// link,
        // or a second launch, starts a new process; this hands it to the running
        // instance — with the `deep-link` feature the URL is re-emitted there as
        // `deep-link://new-url` — and brings the window forward. macOS delivers
        // URLs to the running app itself, so it is a no-op there.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            use tauri::Manager;
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        // Native menu bar (macOS only). Built before the webview loads so the
        // default menu never flashes; custom items reach the webview via a
        // single "menu" event (see menu.rs / components/menu-handler.tsx).
        .setup(|app| {
            #[cfg(target_os = "macos")]
            menu::init(app.handle())?;
            #[cfg(not(target_os = "macos"))]
            let _ = app;
            Ok(())
        })
        .on_menu_event(menu::on_menu_event)
        // Rust panics + webview JS errors both flow through this client; the
        // webview runs its own @sentry/react init (src/lib/sentry.ts), so use
        // the no-injection variant to avoid a second injected SDK.
        .plugin(tauri_plugin_sentry::init_with_no_injection(&sentry_client))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_deep_link::init())
        // Custom streaming protocol that handles large video files (>4 GB) correctly.
        // Tauri's built-in asset:// handler buffers the entire file for non-Range GET
        // requests, which causes OOM errors for 7–8 GB files. This protocol caps every
        // response at CHUNK_SIZE and always returns 206 with a Content-Range header so
        // the webview knows the total file size and makes proper range requests.
        // On Windows the webview reaches this as http://stream.localhost — a different
        // origin from the page — so every response carries CORS headers (see `cors`).
        .register_asynchronous_uri_scheme_protocol("stream", |_ctx, request, responder| {
            if request.method() == Method::OPTIONS {
                responder.respond(preflight_response());
                return;
            }

            let path = stream_path_from_uri(request.uri().path());

            // Capture Range header before moving request into the thread
            let range_header = request
                .headers()
                .get("range")
                .and_then(|v| v.to_str().ok())
                .map(|s| s.to_string());

            std::thread::spawn(move || {
                let mut file = match File::open(&path) {
                    Ok(f) => f,
                    Err(e) => {
                        let status = if e.kind() == std::io::ErrorKind::NotFound {
                            StatusCode::NOT_FOUND
                        } else {
                            StatusCode::FORBIDDEN
                        };
                        responder.respond(
                            cors(Response::builder().status(status))
                                .body(vec![])
                                .unwrap(),
                        );
                        return;
                    }
                };

                let file_size = match file.seek(SeekFrom::End(0)) {
                    Ok(s) => s,
                    Err(_) => {
                        responder.respond(
                            cors(Response::builder().status(StatusCode::INTERNAL_SERVER_ERROR))
                                .body(vec![])
                                .unwrap(),
                        );
                        return;
                    }
                };

                if file_size == 0 {
                    responder.respond(
                        cors(Response::builder().status(StatusCode::NO_CONTENT))
                            .body(vec![])
                            .unwrap(),
                    );
                    return;
                }

                let mime = mime_for_path(&path);

                // Determine the byte range to serve.
                // If no Range header, serve the first CHUNK_SIZE bytes and return 206
                // with the correct total length — WKWebView will then make proper range
                // requests for the remainder rather than stalling on an incomplete body.
                let (start, end) = match range_header.as_deref() {
                    Some(hdr) => {
                        match HttpRange::parse(hdr, file_size) {
                            Ok(ranges) if !ranges.is_empty() => {
                                let r = &ranges[0];
                                let s = r.start;
                                // Cap at CHUNK_SIZE to bound memory usage
                                let e = (s + r.length - 1)
                                    .min(s + CHUNK_SIZE - 1)
                                    .min(file_size - 1);
                                (s, e)
                            }
                            _ => {
                                // Malformed or unsatisfiable range
                                responder.respond(
                                    cors(Response::builder().status(StatusCode::RANGE_NOT_SATISFIABLE))
                                        .header(
                                            "Content-Range",
                                            format!("bytes */{file_size}"),
                                        )
                                        .body(vec![])
                                        .unwrap(),
                                );
                                return;
                            }
                        }
                    }
                    None => {
                        // No Range header: serve first chunk; 206 tells the browser the
                        // real total size so it can request the rest via Range.
                        let end = CHUNK_SIZE.saturating_sub(1).min(file_size - 1);
                        (0u64, end)
                    }
                };

                let chunk_len = (end - start + 1) as usize;
                let mut buf = vec![0u8; chunk_len];

                if file.seek(SeekFrom::Start(start)).is_err()
                    || file.read_exact(&mut buf).is_err()
                {
                    responder.respond(
                        Response::builder()
                            .status(StatusCode::INTERNAL_SERVER_ERROR)
                            .header("Access-Control-Allow-Origin", "*")
                            .body(vec![])
                            .unwrap(),
                    );
                    return;
                }

                let response = cors(Response::builder().status(StatusCode::PARTIAL_CONTENT))
                    .header("Content-Type", mime)
                    .header("Content-Length", chunk_len.to_string())
                    .header(
                        "Content-Range",
                        format!("bytes {start}-{end}/{file_size}"),
                    )
                    .header("Accept-Ranges", "bytes")
                    .body(buf)
                    .unwrap();

                responder.respond(response);
            });
        })
        .manage(Arc::new(ExportJobs::default()))
        .manage(ExportedFiles::default())
        .invoke_handler(tauri::generate_handler![
            export_playlist,
            cancel_export,
            stop_all_exports,
            resume_exports,
            get_temp_dir,
            list_video_files,
            delete_file,
            read_file,
            export_clip_for_ship,
            extract_poster_frame,
            extract_clip_poster,
            video_frames::probe_video,
            video_frames::grab_frames,
            video_frames::find_cuts,
            device_identity::get_device_identity,
            menu::menu_set_enabled,
            menu::menu_set_text,
            menu::menu_game_tabs,
            menu::menu_open_games,
            menu::menu_set_go_keys,
            menu::menu_remove_go_item,
            menu::menu_sync_theme,
            menu::menu_sync_timeline
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            // Sidecars spawned from Rust outlive the app unless stopped here.
            if let tauri::RunEvent::Exit = event {
                use tauri::Manager;
                if let Some(jobs) = app.try_state::<Arc<ExportJobs>>() {
                    jobs.kill_all();
                }
            }
        });
}

/// Filesystem path from the path component of a `stream://` URI.
///
/// `convertFileSrc` percent-encodes the whole path and puts it after a single
/// separator "/", so the handler sees `/%2FUsers%2F…` on macOS and
/// `/C%3A%5CUsers%5C…` on Windows (wry has already undone its
/// `http://stream.localhost` rewrite by then). Drop that separator before
/// decoding — as Tauri's own asset protocol does — or Windows opens `/C:\…`.
fn stream_path_from_uri(uri_path: &str) -> String {
    let encoded = uri_path.strip_prefix('/').unwrap_or(uri_path);
    percent_decode_str(encoded).decode_utf8_lossy().into_owned()
}

/// CORS headers for every stream response. On Windows the page
/// (http://tauri.localhost) and the video (http://stream.localhost) are
/// different origins: without Allow-Origin the probe's fetch() throws and a
/// CORS-mode <video> refuses to play; without Expose-Headers the probe can't
/// read Content-Range, so it never learns the file size.
fn cors(b: tauri::http::response::Builder) -> tauri::http::response::Builder {
    b.header("Access-Control-Allow-Origin", "*").header(
        "Access-Control-Expose-Headers",
        "Content-Range, Accept-Ranges, Content-Length",
    )
}

/// Answer to a CORS preflight. Chromium doesn't preflight what we actually
/// send (a single-range `Range` header is safelisted), but if one ever
/// arrives it must not fall through to the file-reading path.
fn preflight_response() -> Response<Vec<u8>> {
    cors(Response::builder().status(StatusCode::NO_CONTENT))
        .header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
        .header("Access-Control-Allow-Headers", "Range")
        .header("Access-Control-Max-Age", "86400")
        .body(vec![])
        .unwrap()
}

fn mime_for_path(path: &str) -> &'static str {
    let lower = path.to_lowercase();
    if lower.ends_with(".mp4") || lower.ends_with(".m4v") {
        "video/mp4"
    } else if lower.ends_with(".mov") {
        "video/quicktime"
    } else if lower.ends_with(".avi") {
        "video/x-msvideo"
    } else if lower.ends_with(".mkv") {
        "video/x-matroska"
    } else if lower.ends_with(".webm") {
        "video/webm"
    } else if lower.ends_with(".mp3") {
        "audio/mpeg"
    } else if lower.ends_with(".m4a") {
        "audio/mp4"
    } else if lower.ends_with(".aac") {
        "audio/aac"
    } else if lower.ends_with(".wav") {
        "audio/wav"
    } else {
        "application/octet-stream"
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    // ── poster_video_arg ─────────────────────────────────────────────────────

    #[test]
    fn poster_video_arg_takes_a_cloud_games_signed_url_as_it_is() {
        let url = "https://acct.eu.r2.cloudflarestorage.com/videos/cloud-games/a.mp4?X-Amz-Signature=abc&X-Amz-Expires=43200";
        assert_eq!(poster_video_arg(url).unwrap(), url);
    }

    #[test]
    fn poster_video_arg_resolves_a_file_and_refuses_what_isnt_one() {
        let file = std::env::temp_dir().join("sc_poster_arg_test.mp4");
        std::fs::write(&file, b"x").unwrap();
        assert_eq!(poster_video_arg(&file.to_string_lossy()).unwrap(), file.canonicalize().unwrap().to_string_lossy());
        std::fs::remove_file(&file).unwrap();
        assert!(poster_video_arg(&file.to_string_lossy()).is_err());
        assert!(poster_video_arg(&std::env::temp_dir().to_string_lossy()).is_err());
        assert!(poster_video_arg("cloud:nbmrujmazvdoaldirpyx/cloud-games/a.mp4").is_err());
        assert!(poster_video_arg("http://example.com/a.mp4").is_err());
    }

    // ── sidecar_error ────────────────────────────────────────────────────────

    #[test]
    fn sidecar_error_explains_app_control_blocks() {
        for code in [4551, 1260] {
            let e = tauri_plugin_shell::Error::Io(std::io::Error::from_raw_os_error(code));
            let text = sidecar_error(e);
            assert!(text.starts_with("Windows blocked the video tool Scoutable uses"), "{text}");
            assert!(text.contains(&format!("os error {code}")), "{text}");
        }
    }

    #[test]
    fn sidecar_error_keeps_other_errors() {
        let io = std::io::Error::from_raw_os_error(2);
        let expected = io.to_string();
        assert_eq!(sidecar_error(tauri_plugin_shell::Error::Io(io)), expected);
        assert_eq!(
            sidecar_error(tauri_plugin_shell::Error::UnknownProgramName("x".into())),
            "unknown program x"
        );
    }

    // ── build_crop_x_expr goldens ────────────────────────────────────────────
    // The expression grammar is load-bearing: `\,` protects commas at the
    // filtergraph level, and the 2*trunc(../2) wrapper keeps x even for
    // yuv420p. Golden strings pin both.

    #[test]
    fn crop_expr_no_keyframes_is_static_center() {
        assert_eq!(
            build_crop_x_expr(&[]),
            "2*trunc(clip(0.5*iw-ow/2\\,0\\,iw-ow)/2)"
        );
    }

    #[test]
    fn crop_expr_single_keyframe_is_constant() {
        assert_eq!(
            build_crop_x_expr(&[CropKf { t: 3.0, cx: 0.25 }]),
            "2*trunc(clip(0.2500*iw-ow/2\\,0\\,iw-ow)/2)"
        );
    }

    #[test]
    fn crop_expr_two_keyframes_lerp() {
        assert_eq!(
            build_crop_x_expr(&[CropKf { t: 0.0, cx: 0.3 }, CropKf { t: 5.0, cx: 0.7 }]),
            "2*trunc(clip(if(lt(t\\,5.000)\\,lerp(0.3000\\,0.7000\\,(t-0.000)/5.000)\\,0.7000)*iw-ow/2\\,0\\,iw-ow)/2)"
        );
    }

    #[test]
    fn crop_expr_three_keyframes_nest_and_hold_last() {
        assert_eq!(
            build_crop_x_expr(&[
                CropKf { t: 0.0, cx: 0.5 },
                CropKf { t: 2.0, cx: 0.2 },
                CropKf { t: 6.0, cx: 0.8 },
            ]),
            "2*trunc(clip(if(lt(t\\,2.000)\\,lerp(0.5000\\,0.2000\\,(t-0.000)/2.000)\\,if(lt(t\\,6.000)\\,lerp(0.2000\\,0.8000\\,(t-2.000)/4.000)\\,0.8000))*iw-ow/2\\,0\\,iw-ow)/2)"
        );
    }

    #[test]
    fn crop_expr_sorts_and_dedupes_near_duplicate_times() {
        // Unsorted input + a duplicate time within 1ms: must not emit a
        // zero-span lerp (division by ~zero in the ffmpeg evaluator).
        let expr = build_crop_x_expr(&[
            CropKf { t: 4.0, cx: 0.9 },
            CropKf { t: 0.0, cx: 0.1 },
            CropKf { t: 4.0005, cx: 0.6 },
        ]);
        assert_eq!(
            expr,
            "2*trunc(clip(if(lt(t\\,4.000)\\,lerp(0.1000\\,0.9000\\,(t-0.000)/4.000)\\,0.9000)*iw-ow/2\\,0\\,iw-ow)/2)"
        );
    }

    #[test]
    fn collect_video_files_filters_extensions_hidden_and_depth() {
        let base = scratch("videoscan");
        let root = base.join("sandbox");
        std::fs::create_dir_all(root.join("sub/.hidden")).unwrap();
        std::fs::create_dir_all(root.join("a/b/c/d/e/f/g")).unwrap(); // beyond depth 5
        std::fs::write(root.join("game one.MP4"), b"x").unwrap();
        std::fs::write(root.join("sub/practice.mov"), b"xy").unwrap();
        std::fs::write(root.join("sub/notes.txt"), b"x").unwrap();
        std::fs::write(root.join("sub/.hidden/secret.mp4"), b"x").unwrap();
        std::fs::write(root.join(".DS_Store"), b"x").unwrap();
        std::fs::write(root.join("a/b/c/d/e/f/g/deep.mp4"), b"x").unwrap();

        let mut out = Vec::new();
        collect_video_files(&root, 0, &mut out);
        let mut names: Vec<&str> = out.iter().map(|e| e.file_name.as_str()).collect();
        names.sort();
        // Uppercase extension matches; txt, hidden dir, and beyond-depth files don't.
        assert_eq!(names, vec!["game one.MP4", "practice.mov"]);
        let practice = out.iter().find(|e| e.file_name == "practice.mov").unwrap();
        assert_eq!(practice.size, 2);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn render_watermark_png_writes_a_transparent_mark() {
        let path = std::env::temp_dir().join("sc_wm_test.png");
        let _ = std::fs::remove_file(&path);
        render_watermark_png(&path).expect("watermark raster should succeed");
        let img = image::open(&path).expect("png should be readable").to_rgba8();
        assert!(img.width() > 100, "mark should be wide enough to read");
        assert!(img.height() > 15);
        // Transparent background, non-transparent mark.
        assert_eq!(img.get_pixel(0, 0).0[3], 0, "corner should be transparent");
        assert!(
            img.pixels().any(|p| p.0[3] > 0),
            "mark should have visible pixels"
        );
    }

    /// Fresh scratch dir per test — resolve_within takes the base dir as a
    /// parameter precisely so tests never touch the real system temp policy.
    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("sc_test_{}_{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("sandbox")).unwrap();
        dir
    }

    #[test]
    fn resolve_readable_takes_a_file_this_session_exported_and_nothing_else_outside() {
        let base = scratch("readable");
        let sandbox = base.join("sandbox");
        let saved = base.join("My highlight.mp4");
        let other = base.join("other.mp4");
        std::fs::write(&saved, b"x").unwrap();
        std::fs::write(&other, b"x").unwrap();
        let inside = sandbox.join("tmp.mp4");
        std::fs::write(&inside, b"x").unwrap();
        let exported: std::collections::HashSet<_> = [saved.canonicalize().unwrap()].into_iter().collect();
        assert!(resolve_readable(saved.to_str().unwrap(), &sandbox, &exported).is_ok());
        assert!(resolve_readable(inside.to_str().unwrap(), &sandbox, &exported).is_ok());
        assert!(resolve_readable(other.to_str().unwrap(), &sandbox, &exported).is_err());
        assert!(resolve_readable(base.join("missing.mp4").to_str().unwrap(), &sandbox, &exported).is_err());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn resolve_within_accepts_contained_path() {
        let base = scratch("contained");
        let sandbox = base.join("sandbox");
        let file = sandbox.join("file.txt");
        std::fs::write(&file, b"x").unwrap();
        assert!(resolve_within(file.to_str().unwrap(), &sandbox).is_ok());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn resolve_output_within_accepts_a_new_file_in_the_dir() {
        let base = scratch("output_ok");
        let sandbox = base.join("sandbox");
        let out = sandbox.join("poster.jpg");
        let got = resolve_output_within(out.to_str().unwrap(), &sandbox, "t").unwrap();
        assert_eq!(got.file_name().unwrap(), "poster.jpg");
        assert!(got.starts_with(sandbox.canonicalize().unwrap()));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn resolve_output_within_rejects_a_parent_outside_the_dir() {
        let base = scratch("output_outside");
        let sandbox = base.join("sandbox");
        let elsewhere = base.join("elsewhere");
        std::fs::create_dir_all(&elsewhere).unwrap();
        let out = elsewhere.join("poster.jpg");
        assert!(resolve_output_within(out.to_str().unwrap(), &sandbox, "t").is_err());
        // The dir itself has no file name to write.
        assert!(resolve_output_within("/", &sandbox, "t").is_err());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn resolve_within_rejects_dotdot_traversal() {
        let base = scratch("dotdot");
        let sandbox = base.join("sandbox");
        let outside = base.join("outside.txt");
        std::fs::write(&outside, b"x").unwrap();
        // The raw string is prefixed by the sandbox path, so a plain
        // starts_with check accepted it — this is the exact bug being pinned.
        let sneaky = format!("{}/../outside.txt", sandbox.to_str().unwrap());
        assert!(resolve_within(&sneaky, &sandbox).is_err());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[cfg(unix)]
    #[test]
    fn resolve_within_rejects_symlink_escape() {
        let base = scratch("symlink");
        let sandbox = base.join("sandbox");
        let outside = base.join("outside.txt");
        std::fs::write(&outside, b"x").unwrap();
        let link = sandbox.join("link.txt");
        std::os::unix::fs::symlink(&outside, &link).unwrap();
        assert!(resolve_within(link.to_str().unwrap(), &sandbox).is_err());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn resolve_within_rejects_nonexistent_path() {
        let base = scratch("missing");
        let sandbox = base.join("sandbox");
        let missing = sandbox.join("nope.txt");
        assert!(resolve_within(missing.to_str().unwrap(), &sandbox).is_err());
        let _ = std::fs::remove_dir_all(&base);
    }

    // ── stream:// path decoding ──────────────────────────────────────────────
    // `convertFileSrc` percent-encodes the whole filesystem path, so the URI
    // path is "/" + encoded path on every OS; that leading "/" is a separator,
    // not part of the file path. Getting this wrong on Windows means opening
    // "/C:\…" and a 404 for every video.

    #[test]
    fn stream_path_decodes_macos_path() {
        assert_eq!(
            stream_path_from_uri("/%2FUsers%2Fx%2FGame%20vs%20Y.mp4"),
            "/Users/x/Game vs Y.mp4"
        );
    }

    #[test]
    fn stream_path_decodes_windows_drive_path() {
        assert_eq!(
            stream_path_from_uri("/C%3A%5CUsers%5Cx%5Cgame.mp4"),
            r"C:\Users\x\game.mp4"
        );
    }

    #[test]
    fn stream_path_decodes_windows_unc_path() {
        assert_eq!(
            stream_path_from_uri("/%5C%5Cnas%5Cshare%5Cgame.mp4"),
            r"\\nas\share\game.mp4"
        );
    }

    #[test]
    fn stream_path_decodes_utf8_filename() {
        assert_eq!(
            stream_path_from_uri("/%2FUsers%2Fx%2Fm%C3%A4tch.mp4"),
            "/Users/x/mätch.mp4"
        );
    }

    #[test]
    fn stream_path_of_bare_root_is_empty_not_a_panic() {
        assert_eq!(stream_path_from_uri("/"), "");
    }

    #[test]
    fn stream_uri_survives_http_uri_parsing() {
        // What the handler actually receives: wry has already rewritten
        // http://stream.localhost/… back to stream://localhost/…. The http
        // crate must hand us the percent-encoding untouched.
        let uri: tauri::http::Uri = "stream://localhost/C%3A%5CUsers%5Cx%5Cgame.mp4"
            .parse()
            .unwrap();
        assert_eq!(uri.path(), "/C%3A%5CUsers%5Cx%5Cgame.mp4");
        assert_eq!(stream_path_from_uri(uri.path()), r"C:\Users\x\game.mp4");
    }

    // On Windows the page (http://tauri.localhost) and the video
    // (http://stream.localhost) are different origins, so stream responses
    // are read under CORS rules there.

    #[test]
    fn cors_exposes_content_range_to_cross_origin_readers() {
        let res = cors(Response::builder()).body(Vec::<u8>::new()).unwrap();
        let h = res.headers();
        assert_eq!(h["Access-Control-Allow-Origin"].to_str().unwrap(), "*");
        let exposed = h["Access-Control-Expose-Headers"].to_str().unwrap();
        assert!(exposed.contains("Content-Range"), "got {exposed}");
    }

    #[test]
    fn preflight_response_is_an_empty_204_that_allows_range() {
        let res = preflight_response();
        assert_eq!(res.status(), StatusCode::NO_CONTENT);
        assert!(res.body().is_empty());
        let h = res.headers();
        assert_eq!(h["Access-Control-Allow-Origin"].to_str().unwrap(), "*");
        let allowed = h["Access-Control-Allow-Headers"].to_str().unwrap();
        assert!(allowed.contains("Range"), "got {allowed}");
    }

    #[test]
    fn mime_for_path_maps_video_extensions() {
        assert_eq!(mime_for_path("/tmp/a.mp4"), "video/mp4");
        assert_eq!(mime_for_path("/tmp/A.M4V"), "video/mp4");
        assert_eq!(mime_for_path("/tmp/a.mov"), "video/quicktime");
        assert_eq!(mime_for_path("/tmp/a.avi"), "video/x-msvideo");
        assert_eq!(mime_for_path("/tmp/a.mkv"), "video/x-matroska");
        assert_eq!(mime_for_path("/tmp/a.webm"), "video/webm");
        assert_eq!(mime_for_path("/tmp/a.txt"), "application/octet-stream");
        assert_eq!(mime_for_path("/tmp/noext"), "application/octet-stream");
    }

    // ── export frame rate (GitHub #78) ───────────────────────────────────────
    // Text cards rendered at 30 fps joined with 29.97 fps clips made the concat
    // pass variable-rate, and x264 then picked H.264 level 6.2, which iPhones
    // refuse. Every segment and the final pass now share one constant rate.

    #[test]
    fn export_frame_rate_maps_probed_fps_to_ffmpeg_rates() {
        let cases: [(Option<f64>, &str); 11] = [
            (Some(29.97), "30000/1001"),
            (Some(29.970_029_97), "30000/1001"),
            (Some(30.0), "30"),
            (Some(25.0), "25"),
            (Some(50.0), "50"),
            (Some(59.94), "60000/1001"),
            (Some(23.976), "24000/1001"),
            (Some(120.0), "60"),
            (Some(0.0), "30"),
            (Some(f64::NAN), "30"),
            (None, "30"),
        ];
        for (probe, want) in cases {
            assert_eq!(export_frame_rate(probe), want, "probe {probe:?}");
        }
    }

    fn arg_after<'a>(args: &'a [String], flag: &str) -> &'a str {
        let i = args.iter().position(|a| a == flag).unwrap_or_else(|| panic!("{flag} missing"));
        &args[i + 1]
    }

    #[test]
    fn clip_segment_16x9_resamples_to_the_export_rate() {
        let args = clip_segment_args("/v/game.mp4", 10.0, 14.0, None, &[], &[], false, "30000/1001", "/tmp/seg.mp4");
        assert_eq!(&args[..7], ["-y", "-ss", "10.000", "-to", "14.000", "-i", "/v/game.mp4"]);
        assert_eq!(
            arg_after(&args, "-vf"),
            "setpts=PTS-STARTPTS,fps=30000/1001,\
             scale=1280:720:force_original_aspect_ratio=decrease,\
             pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=black,\
             fade=t=in:st=0:d=0.25,fade=t=out:st=3.750:d=0.25"
        );
        assert!(!args.iter().any(|a| a == "-pix_fmt"), "16:9 path keeps the source pixel format");
        assert_eq!(args.last().unwrap(), "/tmp/seg.mp4");
    }

    #[test]
    fn clip_segment_9x16_resamples_before_cropping() {
        let args = clip_segment_args("/v/game.mp4", 0.0, 2.0, Some(&[]), &[], &[], true, "25", "/tmp/seg.mp4");
        assert_eq!(
            arg_after(&args, "-vf"),
            "setpts=PTS-STARTPTS,fps=25,\
             crop=w=min(iw\\,2*trunc(ih*9/32)):h=ih:x=2*trunc(clip(0.5*iw-ow/2\\,0\\,iw-ow)/2):y=0,\
             scale=1080:1920:flags=lanczos,setsar=1,\
             fade=t=in:st=0:d=0.25,fade=t=out:st=1.750:d=0.25"
        );
        assert_eq!(arg_after(&args, "-pix_fmt"), "yuv420p");
    }

    #[test]
    fn ship_clip_args_pin_the_source_rate() {
        // Without fps= the released ffmpeg (7.1) carries a source's irregular
        // timestamps into the clip, and x264 signals level 6.2, which iPhones
        // refuse to play (scouting report clips, 2026-10-24).
        let args = ship_clip_args("/v/game.mp4", 455.9, 468.9, "25", "/tmp/clip.mp4");
        assert_eq!(&args[..7], ["-y", "-ss", "455.900", "-to", "468.900", "-i", "/v/game.mp4"]);
        assert_eq!(
            arg_after(&args, "-vf"),
            "setpts=PTS-STARTPTS,fps=25,\
             scale=960:540:force_original_aspect_ratio=decrease,\
             pad=960:540:(ow-iw)/2:(oh-ih)/2:color=black,\
             fade=t=in:st=0:d=0.25,fade=t=out:st=12.750:d=0.25"
        );
        assert_eq!(arg_after(&args, "-crf"), "28");
        assert_eq!(arg_after(&args, "-b:a"), "96k");
        assert_eq!(args.last().unwrap(), "/tmp/clip.mp4");
    }

    fn overlay(png: &str, from: f64, to: f64) -> OverlayInput<'_> {
        OverlayInput { png, looped: false, from, to }
    }

    #[test]
    fn clip_segment_without_overlays_keeps_the_single_input_vf_path() {
        let args = clip_segment_args("/v/game.mp4", 10.0, 14.0, None, &[], &[], false, "30000/1001", "/tmp/seg.mp4");
        assert_eq!(
            args,
            [
                "-y", "-ss", "10.000", "-to", "14.000", "-i", "/v/game.mp4",
                "-vf",
                "setpts=PTS-STARTPTS,fps=30000/1001,\
                 scale=1280:720:force_original_aspect_ratio=decrease,\
                 pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=black,\
                 fade=t=in:st=0:d=0.25,fade=t=out:st=3.750:d=0.25",
                "-af", "asetpts=PTS-STARTPTS",
                "-c:v", "libx264", "-preset", "fast", "-crf", "23",
                "-c:a", "aac", "-b:a", "128k",
                "/tmp/seg.mp4",
            ]
        );
    }

    #[test]
    fn clip_segment_hard_cuts_have_no_fades() {
        let args = clip_segment_args_with("/v/game.mp4", 0.0, 3.0, Some(&[]), &[], &[], true, "25", "/tmp/seg.mp4", false);
        let vf = &args[args.iter().position(|a| a == "-vf").unwrap() + 1];
        assert!(!vf.contains("fade="), "{vf}");
        assert!(vf.ends_with(",null"), "{vf}");
        let card = text_card_args_with("/tmp/card.png", 2.0, "25", "/tmp/t.mp4", false);
        assert_eq!(card[card.iter().position(|a| a == "-vf").unwrap() + 1], "null");
    }

    #[test]
    fn clip_segment_16x9_overlay_sits_after_the_geometry_and_before_the_fades() {
        let args = clip_segment_args(
            "/v/game.mp4", 10.0, 14.0, None, &[overlay("/tmp/ov.png", 0.0, 4.0)], &[], false, "30000/1001", "/tmp/seg.mp4",
        );
        assert_eq!(&args[..9], ["-y", "-ss", "10.000", "-to", "14.000", "-i", "/v/game.mp4", "-i", "/tmp/ov.png"]);
        assert_eq!(
            arg_after(&args, "-filter_complex"),
            "[0:v]setpts=PTS-STARTPTS,fps=30000/1001,\
             scale=1280:720:force_original_aspect_ratio=decrease,\
             pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=black[v0];\
             [v0][1:v]overlay=0:0:enable=gte(t\\,0.000)*lt(t\\,4.000)[v1];\
             [v1]fade=t=in:st=0:d=0.25,fade=t=out:st=3.750:d=0.25[outv]"
        );
        assert!(!args.iter().any(|a| a == "-vf"), "overlays need -filter_complex: {args:?}");
        let maps: Vec<&str> = args.windows(2).filter(|w| w[0] == "-map").map(|w| w[1].as_str()).collect();
        assert_eq!(maps, ["[outv]", "0:a:0"], "a -map turns auto-selection off, so the audio must be named");
        assert_eq!(arg_after(&args, "-af"), "asetpts=PTS-STARTPTS");
        assert!(!args.iter().any(|a| a == "-pix_fmt"), "16:9 path keeps the source pixel format");
        assert_eq!(args.last().unwrap(), "/tmp/seg.mp4");
    }

    #[test]
    fn clip_segment_9x16_overlay_follows_crop_scale_and_setsar() {
        let args = clip_segment_args(
            "/v/game.mp4", 0.0, 2.0, Some(&[]), &[overlay("/tmp/ov.png", 0.0, 2.0)], &[], true, "25", "/tmp/seg.mp4",
        );
        assert_eq!(
            arg_after(&args, "-filter_complex"),
            "[0:v]setpts=PTS-STARTPTS,fps=25,\
             crop=w=min(iw\\,2*trunc(ih*9/32)):h=ih:x=2*trunc(clip(0.5*iw-ow/2\\,0\\,iw-ow)/2):y=0,\
             scale=1080:1920:flags=lanczos,setsar=1[v0];\
             [v0][1:v]overlay=0:0:enable=gte(t\\,0.000)*lt(t\\,2.000)[v1];\
             [v1]fade=t=in:st=0:d=0.25,fade=t=out:st=1.750:d=0.25[outv]"
        );
        assert_eq!(arg_after(&args, "-pix_fmt"), "yuv420p");
    }

    #[test]
    fn clip_segment_chains_timed_overlays_in_input_order() {
        let args = clip_segment_args(
            "/v/game.mp4", 10.0, 14.0, None,
            &[overlay("/tmp/a.png", 0.5, 2.0), overlay("/tmp/b.png", 1.0, 3.25)], &[],
            false, "25", "/tmp/seg.mp4",
        );
        assert_eq!(&args[7..11], ["-i", "/tmp/a.png", "-i", "/tmp/b.png"]);
        let graph = arg_after(&args, "-filter_complex");
        assert!(
            graph.contains(
                "[v0];[v0][1:v]overlay=0:0:enable=gte(t\\,0.500)*lt(t\\,2.000)[v1];\
                 [v1][2:v]overlay=0:0:enable=gte(t\\,1.000)*lt(t\\,3.250)[v2];[v2]fade=t=in"
            ),
            "{graph}"
        );
        assert!(graph.ends_with("fade=t=out:st=3.750:d=0.25[outv]"), "{graph}");
    }

    #[test]
    fn clip_segment_deserializes_overlays_and_defaults_to_none() {
        let json = r#"[{"kind":"clip","video_path":"/v/g.mp4","start":1.0,"end":4.0,
            "overlays":[{"png_base64":"AAAA","from_seconds":0,"to_seconds":3}]},
            {"kind":"clip","video_path":"/v/g.mp4","start":1.0,"end":4.0}]"#;
        let segments: Vec<ExportSegment> = serde_json::from_str(json).unwrap();
        assert!(matches!(&segments[0], ExportSegment::Clip { overlays, .. }
            if overlays.len() == 1 && overlays[0].png_base64 == "AAAA" && overlays[0].to_seconds == 3.0));
        assert!(matches!(&segments[1], ExportSegment::Clip { overlays, .. } if overlays.is_empty()));
    }

    fn piece(from: f64, to: f64, speed: f64, hold: f64) -> ClipPiece {
        ClipPiece { from_seconds: from, to_seconds: to, speed, hold_seconds: hold, ..Default::default() }
    }

    #[test]
    fn clip_segment_with_a_hold_splits_pads_and_concats_before_the_overlays() {
        let args = clip_segment_args(
            "/v/game.mp4", 10.0, 14.0, None,
            &[overlay("/tmp/d.png", 1.0, 2.999), overlay("/tmp/n.png", 0.0, 6.0)],
            &[piece(0.0, 1.0, 1.0, 2.0), piece(1.0, 4.0, 1.0, 0.0)],
            false, "30000/1001", "/tmp/seg.mp4",
        );
        assert_eq!(
            &args[..11],
            ["-y", "-ss", "10.000", "-to", "14.000", "-i", "/v/game.mp4", "-i", "/tmp/d.png", "-i", "/tmp/n.png"]
        );
        assert_eq!(
            arg_after(&args, "-filter_complex"),
            "[0:v]setpts=PTS-STARTPTS,fps=30000/1001,\
             scale=1280:720:force_original_aspect_ratio=decrease,\
             pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=black,split=2[s0][s1];\
             [s0]trim=end=1.000,setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=2.000[p0];\
             [s1]trim=start=1.000,setpts=PTS-STARTPTS[p1];\
             [0:a:0]asetpts=PTS-STARTPTS,asplit=2[a0][a1];\
             [a0]atrim=end=1.000,asetpts=PTS-STARTPTS,apad=pad_dur=2.000[q0];\
             [a1]atrim=start=1.000,asetpts=PTS-STARTPTS[q1];\
             [p0][q0][p1][q1]concat=n=2:v=1:a=1[v0][outa];\
             [v0][1:v]overlay=0:0:enable=gte(t\\,1.000)*lt(t\\,2.999)[v1];\
             [v1][2:v]overlay=0:0:enable=gte(t\\,0.000)*lt(t\\,6.000)[v2];\
             [v2]fade=t=in:st=0:d=0.25,fade=t=out:st=5.750:d=0.25[outv]"
        );
        let maps: Vec<&str> = args.windows(2).filter(|w| w[0] == "-map").map(|w| w[1].as_str()).collect();
        assert_eq!(maps, ["[outv]", "[outa]"], "the audio comes out of the graph");
        assert!(!args.iter().any(|a| a == "-af" || a == "-vf" || a == "-pix_fmt"), "{args:?}");
        assert_eq!(
            &args[args.len() - 11..],
            ["-c:v", "libx264", "-preset", "fast", "-crf", "23", "-c:a", "aac", "-b:a", "128k", "/tmp/seg.mp4"]
        );
    }

    #[test]
    fn clip_segment_slow_piece_stretches_video_and_audio() {
        // The slow piece and the one before it are one run up to the held frame: one time map, in-between frames
        // drawn at 720 px, padded and trimmed to its exact length, then held; the sound stretched at its pitch
        // (a playlist's), joined and made exactly as long.
        let args = clip_segment_args(
            "/v/game.mp4", 10.0, 14.0, None,
            &[overlay("/tmp/d.png", 1.5, 3.499), overlay("/tmp/n.png", 0.0, 6.5)],
            &[piece(0.0, 0.5, 1.0, 0.0), piece(0.5, 1.0, 0.5, 2.0), piece(1.0, 4.0, 1.0, 0.0)],
            false, "25", "/tmp/seg.mp4",
        );
        assert_eq!(
            args.join(" "),
            "-y -ss 10.000 -to 14.000 -i /v/game.mp4 -i /tmp/d.png -i /tmp/n.png -filter_complex \
             [0:v]setpts=PTS-STARTPTS,fps=25,scale=1280:720:force_original_aspect_ratio=decrease,\
             pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=black,split=2[s0][s1];\
             [s0]trim=end=1.000,setpts=PTS-STARTPTS,\
             setpts=(if(lt(T\\,0.500000)\\,0.000000+(T-0.000000)/1\\,0.500000+(T-0.500000)/0.5))/TB,\
             scale=-2:720:flags=bicubic,minterpolate=fps=25:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1,\
             scale=1280:720:flags=lanczos,setsar=1,tpad=stop_mode=clone:stop_duration=0.5,trim=duration=1.500000,\
             tpad=stop_mode=clone:stop_duration=2.000[p0];\
             [s1]trim=start=1.000,setpts=PTS-STARTPTS[p1];\
             [0:a:0]asetpts=PTS-STARTPTS,asplit=3[a0][a1][a2];\
             [a0]atrim=end=0.500,asetpts=PTS-STARTPTS[b0];\
             [a1]atrim=start=0.500:end=1.000,asetpts=PTS-STARTPTS,atempo=0.5[b1];\
             [b0][b1]concat=n=2:v=0:a=1,apad=whole_dur=1.500000,atrim=duration=1.500000,apad=pad_dur=2.000[q0];\
             [a2]atrim=start=1.000,asetpts=PTS-STARTPTS[q1];\
             [p0][q0][p1][q1]concat=n=2:v=1:a=1[v0][outa];\
             [v0][1:v]overlay=0:0:enable=gte(t\\,1.500)*lt(t\\,3.499)[v1];\
             [v1][2:v]overlay=0:0:enable=gte(t\\,0.000)*lt(t\\,6.500)[v2];\
             [v2]fade=t=in:st=0:d=0.25,fade=t=out:st=6.250:d=0.25[outv] \
             -map [outv] -map [outa] -c:v libx264 -preset fast -crf 23 -c:a aac -b:a 128k /tmp/seg.mp4"
        );
    }

    #[test]
    fn clip_segment_quarter_speed_chains_two_atempos() {
        let args = clip_segment_args(
            "/v/game.mp4", 10.0, 14.0, None, &[],
            &[piece(0.0, 1.0, 1.0, 0.0), piece(1.0, 2.0, 0.25, 0.0), piece(2.0, 4.0, 1.0, 0.0)],
            false, "25", "/tmp/seg.mp4",
        );
        let graph = arg_after(&args, "-filter_complex");
        assert!(graph.contains("split=1[s0];[s0]setpts=PTS-STARTPTS,setpts=(if(lt(T\\,1.000000)\\,0.000000+(T-0.000000)/1\\,if(lt(T\\,2.000000)\\,1.000000+(T-1.000000)/0.25\\,5.000000+(T-2.000000)/1)))/TB,"), "{graph}");
        assert!(graph.contains("trim=duration=7.000000[p0]"), "{graph}");
        assert!(graph.contains("[a1]atrim=start=1.000:end=2.000,asetpts=PTS-STARTPTS,atempo=0.5,atempo=0.5[b1]"), "{graph}");
        assert!(graph.ends_with("concat=n=1:v=1:a=1[v0][outa];[v0]fade=t=in:st=0:d=0.25,fade=t=out:st=6.750:d=0.25[outv]"), "{graph}");
        assert_eq!(args.iter().filter(|a| *a == "-i").count(), 1);
    }

    #[test]
    fn clip_segment_lone_slow_piece_has_no_trim() {
        let args = clip_segment_args("/v/game.mp4", 10.0, 14.0, None, &[], &[piece(0.0, 4.0, 0.5, 0.0)], false, "25", "/tmp/seg.mp4");
        let graph = arg_after(&args, "-filter_complex");
        assert!(graph.contains(",split=1[s0];[s0]setpts=PTS-STARTPTS,setpts=(0.000000+(T-0.000000)/0.5)/TB,"), "{graph}");
        assert!(graph.contains("asplit=1[a0];[a0]asetpts=PTS-STARTPTS,atempo=0.5[b0];[b0]anull,apad=whole_dur=8.000000,atrim=duration=8.000000[q0];"), "{graph}");
        assert!(graph.contains("[p0][q0]concat=n=1:v=1:a=1[v0][outa]"), "{graph}");
        assert!(graph.ends_with("fade=t=out:st=7.750:d=0.25[outv]"), "{graph}");
    }

    #[test]
    fn a_highlight_eases_into_slow_motion_and_its_sound_drops_in_pitch() {
        // 1×, an ease into ½×, ½× muted, an ease back out, 1×: one run, one time map, the eases' sound in slices
        // that glide in pitch, and the muted stretch faded out over the ease in and back over the ease out.
        let ease_in = ClipPiece { from_seconds: 1.0, to_seconds: 1.3, speed: 1.0, speed_to: Some(0.5), hold_seconds: 0.0, muted: true };
        let core = ClipPiece { from_seconds: 1.3, to_seconds: 2.7, speed: 0.5, hold_seconds: 0.0, muted: true, ..Default::default() };
        let ease_out = ClipPiece { from_seconds: 2.7, to_seconds: 3.0, speed: 0.5, speed_to: Some(1.0), hold_seconds: 0.0, muted: true };
        let pieces = [piece(0.0, 1.0, 1.0, 0.0), ease_in, core, ease_out, piece(3.0, 4.0, 1.0, 0.0)];
        let ease = 0.3 * (2.0f64).ln() / 0.5;
        assert!((ease_in.output() - ease).abs() < 1e-9 && (ease_out.output() - ease).abs() < 1e-9);
        let total = 1.0 + ease + 2.8 + ease + 1.0;
        assert!((pieces_output_duration(&pieces) - total).abs() < 1e-9);
        let graph = pieces_graph_with(&pieces, "null", "25", "0:a:0", "", (1080, 1920), true);
        assert!(graph.contains("split=1[s0];[s0]setpts=PTS-STARTPTS,setpts=(if(lt(T\\,1.000000)\\,"), "{graph}");
        assert!(graph.contains("log((1+-1.666666667*(T-1.000000))/1)/-1.666666667"), "the ease in's time map: {graph}");
        assert!(graph.contains("scale=1080:1920:flags=lanczos,setsar=1"), "{graph}");
        assert!(graph.contains(&format!("trim=duration={total:.6}[p0]")), "{graph}");
        // 1 + 8 + 1 + 8 + 1 sound parts, the core a slowed record at half the rate.
        assert!(graph.contains("asplit=19["), "{graph}");
        assert!(graph.contains("asetpts=PTS-STARTPTS,aresample=44100,asetrate=22050,aresample=44100[b9]"), "{graph}");
        assert!(graph.contains("concat=n=19:v=0:a=1,volume='if(lt(t\\,1.000000)\\,1\\,if(lt(t\\,"), "{graph}");
        assert!(!graph.contains("atempo"), "{graph}");
    }

    #[test]
    fn clip_segment_9x16_pieces_crop_before_the_split() {
        let args = clip_segment_args(
            "/v/game.mp4", 0.0, 2.0, Some(&[]), &[],
            &[piece(0.0, 1.0, 1.0, 3.0), piece(1.0, 2.0, 1.0, 0.0)],
            true, "25", "/tmp/seg.mp4",
        );
        let graph = arg_after(&args, "-filter_complex");
        assert!(graph.starts_with("[0:v]setpts=PTS-STARTPTS,fps=25,crop=w=min(iw\\,2*trunc(ih*9/32)):h=ih:x="), "{graph}");
        assert!(graph.contains(",scale=1080:1920:flags=lanczos,setsar=1,split=2[s0][s1];"), "{graph}");
        assert!(graph.ends_with("fade=t=out:st=4.750:d=0.25[outv]"), "{graph}");
        assert_eq!(arg_after(&args, "-pix_fmt"), "yuv420p");
    }

    #[test]
    fn clip_segment_deserializes_pieces_and_defaults_to_empty() {
        let json = r#"[{"kind":"clip","video_path":"/v/g.mp4","start":1.0,"end":4.0,
            "pieces":[{"from_seconds":0,"to_seconds":1,"speed":0.5,"hold_seconds":2},
                      {"from_seconds":1,"to_seconds":3,"speed":1,"hold_seconds":0}]},
            {"kind":"clip","video_path":"/v/g.mp4","start":1.0,"end":4.0}]"#;
        let segments: Vec<ExportSegment> = serde_json::from_str(json).unwrap();
        assert!(matches!(&segments[0], ExportSegment::Clip { pieces, .. }
            if pieces.len() == 2 && pieces[0].speed == 0.5 && pieces[0].hold_seconds == 2.0));
        assert!(matches!(&segments[1], ExportSegment::Clip { pieces, .. } if pieces.is_empty()));
    }

    #[test]
    fn validate_pieces_accepts_a_covering_timeline() {
        let ok = [piece(0.0, 1.0, 1.0, 0.2), piece(1.002, 1.052, 0.5, 15.0), piece(1.052, 4.0, 1.0, 0.0)];
        assert_eq!(validate_pieces(&ok, 4.0, 1), Ok(()));
        assert_eq!(validate_pieces(&[], 4.0, 1), Ok(()));
    }

    #[test]
    fn validate_pieces_rejects_bad_pieces_with_their_numbers() {
        let cases: [(Vec<ClipPiece>, &str); 6] = [
            (vec![piece(0.0, f64::NAN, 1.0, 0.0)], "Piece 1 of segment 3 has an invalid time"),
            (vec![piece(0.0, 1.0, 1.0, 0.0), piece(1.0, 4.0, 0.3, 0.0)], "Piece 2 of segment 3 has an invalid speed"),
            (vec![piece(0.0, 1.0, 1.0, 0.1), piece(1.0, 4.0, 1.0, 0.0)], "Piece 1 of segment 3 has an invalid hold"),
            (vec![piece(0.0, 0.049, 1.0, 0.0), piece(0.049, 4.0, 1.0, 0.0)], "Piece 1 of segment 3 is too short"),
            (vec![piece(0.0, 1.0, 1.0, 0.0), piece(1.01, 4.0, 1.0, 0.0)], "The pieces of segment 3 don't cover the clip"),
            (vec![piece(0.0, 1.0, 1.0, 0.0), piece(1.0, 3.9, 1.0, 0.0)], "The pieces of segment 3 don't cover the clip"),
        ];
        for (pieces, message) in cases {
            assert_eq!(validate_pieces(&pieces, 4.0, 3), Err(message.to_string()));
        }
    }

    fn png_base64(w: u32, h: u32) -> String {
        use base64::Engine;
        let img = image::RgbImage::new(w, h);
        let mut out = std::io::Cursor::new(Vec::new());
        img.write_to(&mut out, image::ImageFormat::Png).unwrap();
        base64::engine::general_purpose::STANDARD.encode(out.into_inner())
    }

    #[test]
    fn image_segment_deserializes_from_the_app() {
        let json = r#"[{"kind":"image","png_base64":"AAAA","duration_seconds":5.0}]"#;
        let segments: Vec<ExportSegment> = serde_json::from_str(json).unwrap();
        assert!(matches!(&segments[0], ExportSegment::Image { png_base64, duration_seconds, .. }
            if png_base64 == "AAAA" && (*duration_seconds - 5.0).abs() < f64::EPSILON));
    }

    #[test]
    fn card_png_must_match_the_export_size() {
        assert!(decode_card_png(&png_base64(1280, 720), false).is_ok());
        assert!(decode_card_png(&png_base64(1080, 1920), true).is_ok());
        let err = decode_card_png(&png_base64(1280, 720), true).unwrap_err();
        assert_eq!(err, "Card image is 1280x720, expected 1080x1920");
    }

    #[test]
    fn card_png_rejects_bad_input() {
        assert!(decode_card_png("not base64!", false).unwrap_err().contains("base64"));
        use base64::Engine;
        let not_png = base64::engine::general_purpose::STANDARD.encode(b"GIF89a....");
        assert!(decode_card_png(&not_png, false).unwrap_err().contains("PNG"));
    }

    #[test]
    fn clip_poster_without_a_drawing_is_the_plain_frame() {
        let args = clip_poster_args(12.5, "/v/game.mp4", None, "/tmp/p.jpg");
        assert_eq!(
            args,
            ["-y", "-ss", "12.500", "-i", "/v/game.mp4", "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "4", "/tmp/p.jpg"]
        );
    }

    #[test]
    fn clip_poster_with_a_drawing_burns_it_into_the_exports_frame() {
        let args = clip_poster_args(12.5, "/v/game.mp4", Some("/tmp/d.png"), "/tmp/p.jpg");
        assert_eq!(
            args,
            [
                "-y", "-ss", "12.500", "-i", "/v/game.mp4", "-i", "/tmp/d.png",
                "-filter_complex",
                "[0:v]scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=black[b];\
                 [b][1:v]overlay=0:0,scale=640:360,setsar=1[out]",
                "-map", "[out]", "-frames:v", "1", "-q:v", "4", "/tmp/p.jpg",
            ]
        );
    }

    #[test]
    fn text_card_is_rendered_at_the_export_rate() {
        let args = text_card_args("/tmp/card.png", 3.0, "25", "/tmp/t.mp4");
        assert_eq!(arg_after(&args, "-framerate"), "25");
        assert!(!args.iter().any(|a| a == "30"), "no hard-coded 30 fps left: {args:?}");
        assert_eq!(arg_after(&args, "-t"), "3.000");
        assert_eq!(args.last().unwrap(), "/tmp/t.mp4");
    }

    #[test]
    fn clip_segment_volume_scales_the_sound() {
        let quiet = SegmentAudio { volume: Some(0.35), silent: false, ..Default::default() };
        let args = clip_segment_args_full("/v/game.mp4", 10.0, 14.0, None, &[], &[], false, "25", "/tmp/seg.mp4", true, quiet);
        assert_eq!(arg_after(&args, "-af"), "asetpts=PTS-STARTPTS,volume=0.350");
        // Full sound sends the argv it always did.
        let full = clip_segment_args_full("/v/game.mp4", 10.0, 14.0, None, &[], &[], false, "25", "/tmp/seg.mp4", true, SegmentAudio { volume: Some(1.0), silent: false, ..Default::default() });
        assert_eq!(full, clip_segment_args("/v/game.mp4", 10.0, 14.0, None, &[], &[], false, "25", "/tmp/seg.mp4"));
        let muted = clip_segment_args_full("/v/game.mp4", 10.0, 14.0, None, &[], &[], false, "25", "/tmp/seg.mp4", true, SegmentAudio { volume: Some(0.0), silent: false, ..Default::default() });
        assert_eq!(arg_after(&muted, "-af"), "asetpts=PTS-STARTPTS,volume=0.000");
    }

    #[test]
    fn clip_segment_with_pieces_scales_before_the_split() {
        let args = clip_segment_args_full(
            "/v/game.mp4", 10.0, 14.0, None, &[],
            &[piece(0.0, 2.0, 1.0, 0.0), piece(2.0, 4.0, 0.5, 0.0)],
            false, "25", "/tmp/seg.mp4", true, SegmentAudio { volume: Some(0.5), silent: false, ..Default::default() },
        );
        assert!(arg_after(&args, "-filter_complex").contains(";[0:a:0]asetpts=PTS-STARTPTS,volume=0.500,asplit=2[a0][a1];"));
    }

    #[test]
    fn clip_segment_without_sound_maps_a_silent_track() {
        let silent = SegmentAudio { volume: None, silent: true, ..Default::default() };
        // Plain: the silence is input 1, as long as the stretch, and both streams are named.
        let plain = clip_segment_args_full("/v/game.mp4", 10.0, 14.0, None, &[], &[], false, "25", "/tmp/seg.mp4", true, silent);
        let joined = plain.join(" ");
        assert!(joined.contains("-i /v/game.mp4 -f lavfi -t 4.000 -i anullsrc=channel_layout=stereo:sample_rate=44100 -map 0:v:0 -map 1:a:0 -vf "), "{joined}");
        // With overlays: the silence comes after them, and is what's mapped.
        let over = clip_segment_args_full("/v/game.mp4", 10.0, 14.0, None, &[overlay("/tmp/o.png", 0.0, 4.0)], &[], false, "25", "/tmp/seg.mp4", true, silent);
        let joined = over.join(" ");
        assert!(joined.contains("-i /tmp/o.png -f lavfi -t 4.000 -i anullsrc"), "{joined}");
        assert!(joined.contains("-map [outv] -map 2:a:0"), "{joined}");
        // With pieces: the graph's sound is the silence.
        let pieced = clip_segment_args_full("/v/game.mp4", 10.0, 14.0, None, &[], &[piece(0.0, 4.0, 0.5, 0.0)], false, "25", "/tmp/seg.mp4", true, silent);
        assert!(arg_after(&pieced, "-filter_complex").contains(";[1:a:0]asetpts=PTS-STARTPTS,asplit=1[a0];"));
    }

    #[test]
    fn clip_segment_deserializes_volume_and_defaults_to_none() {
        let json = r#"[{"kind":"clip","video_path":"/v/g.mp4","start":1.0,"end":4.0,"volume":0.25},
            {"kind":"clip","video_path":"/v/g.mp4","start":1.0,"end":4.0}]"#;
        let segments: Vec<ExportSegment> = serde_json::from_str(json).unwrap();
        assert!(matches!(&segments[0], ExportSegment::Clip { volume: Some(v), .. } if *v == 0.25));
        assert!(matches!(&segments[1], ExportSegment::Clip { volume: None, .. }));
    }

    #[test]
    fn a_long_filter_goes_in_a_file_so_windows_can_start_ffmpeg() {
        let zooms: Vec<ZoomKf> = (0..16)
            .map(|k| ZoomKf { from: k as f64 * 2.0, to: k as f64 * 2.0 + 1.5, scale: 1.5, x: 0.3, y: 0.6, ..Default::default() })
            .collect();
        let args = clip_segment_args_zoomed("/v.mp4", 0.0, 34.0, None, &[], &[], true, "30000/1001", "/o.mp4", false, SegmentAudio::default(), &zooms);
        let graph = args[args.iter().position(|a| a == "-vf").unwrap() + 1].clone();
        assert!(graph.len() > FILTER_ARG_LIMIT);
        let file = std::env::temp_dir().join(format!("sc_graph_test_{}.txt", std::process::id()));
        let spilled = spill_long_filters(args.clone(), &file, FILTER_ARG_LIMIT).unwrap();
        let k = spilled.iter().position(|a| a == "-/vf").expect("the graph moved to a file");
        assert_eq!(spilled[k + 1], file.to_string_lossy());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), graph);
        assert!(spilled.iter().map(|a| a.len() + 1).sum::<usize>() < 8_000, "the command line stays short");
        let _ = std::fs::remove_file(&file);
        // A short graph stays where it was: the argv of an ordinary export doesn't change.
        let short = clip_segment_args("/v.mp4", 0.0, 3.0, None, &[], &[], true, "25", "/o.mp4");
        assert_eq!(spill_long_filters(short.clone(), &file, FILTER_ARG_LIMIT).unwrap(), short);
        assert!(!file.exists());
    }

    #[test]
    fn a_held_zoom_end_has_no_ease() {
        let base = ZoomKf { from: 1.0, to: 3.0, scale: 2.0, x: 0.5, y: 0.5, ..Default::default() };
        let eased = build_zoom_filter(&[base], 1080, 1920, "25").unwrap();
        let held = build_zoom_filter(&[ZoomKf { hold_out: true, ..base }], 1080, 1920, "25").unwrap();
        let whole = build_zoom_filter(&[ZoomKf { hold_in: true, hold_out: true, ..base }], 1080, 1920, "25").unwrap();
        assert!(eased.contains("(3.000-(in/(25)))"), "eases out before 3 s");
        assert!(!held.contains("(3.000-(in/(25)))"), "a held end doesn't ease out");
        assert!(held.contains("((in/(25))-1.000)"), "but it still eases in");
        assert!(!whole.contains("((in/(25))-1.000)") && whole.contains("1+1.0000*1"), "a zoom held at both ends is simply in");
        // An export that holds nothing sends no new fields and gets the same filter.
        let parsed: ZoomKf = serde_json::from_str(r#"{"from":1,"to":3,"scale":2,"x":0.5,"y":0.5}"#).unwrap();
        assert_eq!(parsed, base);
        let parsed: ZoomKf = serde_json::from_str(r#"{"from":1,"to":3,"scale":2,"x":0.5,"y":0.5,"holdOut":true}"#).unwrap();
        assert!(parsed.hold_out && !parsed.hold_in);
    }

    #[test]
    fn a_zoom_stretches_its_part_of_the_picture_over_the_frame() {
        assert_eq!(build_zoom_filter(&[], 1080, 1920, "25"), None);
        // A zoom that isn't one (no larger, or no length) is left out.
        assert_eq!(build_zoom_filter(&[ZoomKf { from: 1.0, to: 1.0, scale: 2.0, x: 0.5, y: 0.5, ..Default::default() }], 1080, 1920, "25"), None);
        let f = build_zoom_filter(&[ZoomKf { from: 1.0, to: 2.5, scale: 1.5, x: 0.7, y: 0.4, ..Default::default() }], 1080, 1920, "30000/1001").unwrap();
        assert!(f.starts_with("perspective=x0=st(0\\,if(between((in/(30000/1001))\\,1.000\\,2.500)\\,1+0.5000*min("), "{f}");
        assert!(f.contains("+1080*clip(if(between((in/(30000/1001))\\,1.000\\,2.500)\\,0.7000\\,0.5)*ld(0)-0.5\\,0\\,ld(0)-1)/ld(0)"), "{f}");
        assert!(f.ends_with(":interpolation=cubic:eval=frame:enable=between(t\\,1.000\\,2.500)"), "{f}");
        // In the clip's graph it follows the 9:16 crop and scale; without zooms the graph is as it always was.
        let zoomed = clip_segment_args_zoomed("/v.mp4", 0.0, 3.0, None, &[], &[], true, "25", "/o.mp4", false, SegmentAudio::default(), &[ZoomKf { from: 1.0, to: 2.5, scale: 1.5, x: 0.7, y: 0.4, ..Default::default() }]);
        assert!(arg_after(&zoomed, "-vf").contains("scale=1080:1920:flags=lanczos,setsar=1,perspective=x0="));
        assert_eq!(
            clip_segment_args_zoomed("/v.mp4", 0.0, 3.0, None, &[], &[], true, "25", "/o.mp4", false, SegmentAudio::default(), &[]),
            clip_segment_args_full("/v.mp4", 0.0, 3.0, None, &[], &[], true, "25", "/o.mp4", false, SegmentAudio::default())
        );
    }

    fn song() -> MusicTrack {
        MusicTrack { path: "/m/song.mp3".into(), start_seconds: 12.5, play_seconds: 30.0, volume: 0.8, fade_in_seconds: 1.0, fade_out_seconds: 2.0, delay_seconds: 0.0 }
    }

    #[test]
    fn concat_pass_starts_a_song_later_in_the_video() {
        let inputs = ["/tmp/a.mp4".to_string()];
        let later = MusicTrack { delay_seconds: 7.25, play_seconds: 10.0, ..song() };
        let graph = arg_after(&concat_args_with(&inputs, None, true, "25", "/out.mp4", Some(&later)), "-filter_complex").to_string();
        assert!(
            graph.contains("afade=t=in:st=0:d=1.000,afade=t=out:st=8.000:d=2.000,adelay=delays=7250:all=1,apad[mu]"),
            "{graph}"
        );
        // An older build's track (no delay sent) reads as from the start.
        let old: MusicTrack = serde_json::from_str(
            r#"{"path":"/m/s.mp3","startSeconds":0,"playSeconds":5,"volume":1,"fadeInSeconds":0,"fadeOutSeconds":0}"#,
        )
        .unwrap();
        assert_eq!(old.delay_seconds, 0.0);
    }

    #[test]
    fn concat_pass_mixes_music_after_the_join() {
        let inputs = ["/tmp/a.mp4".to_string(), "/tmp/b.mp4".to_string()];
        let args = concat_args_with(&inputs, None, true, "25", "/out.mp4", Some(&song()));
        let joined = args.join(" ");
        assert!(joined.contains("-i /tmp/b.mp4 -ss 12.500 -i /m/song.mp3 -filter_complex "), "{joined}");
        assert_eq!(
            arg_after(&args, "-filter_complex"),
            "[0:v:0][0:a:0][1:v:0][1:a:0]concat=n=2:v=1:a=1[outv][ga];\
             [2:a:0]atrim=duration=30.000,asetpts=PTS-STARTPTS,aresample=44100,aformat=channel_layouts=stereo,volume=0.800,\
             afade=t=in:st=0:d=1.000,afade=t=out:st=28.000:d=2.000,apad[mu];\
             [ga]aresample=44100,aformat=channel_layouts=stereo[gs];\
             [gs][mu]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[outa]"
        );
        // Without a song the pass is as it always was.
        assert_eq!(concat_args_with(&inputs, None, true, "25", "/out.mp4", None), concat_args(&inputs, None, true, "25", "/out.mp4"));
    }

    #[test]
    fn concat_pass_keeps_the_watermark_input_index_with_music() {
        let inputs = ["/tmp/a.mp4".to_string()];
        let args = concat_args_with(&inputs, Some("/tmp/wm.png"), true, "25", "/out.mp4", Some(&song()));
        let graph = arg_after(&args, "-filter_complex");
        assert!(graph.starts_with("[0:v:0][0:a:0]concat=n=1:v=1:a=1[cv][ga];[cv][1:v]overlay=(W-w)/2:H-h-700[outv];[2:a:0]atrim"), "{graph}");
    }

    #[test]
    fn an_unmarked_end_card_is_joined_after_the_watermark() {
        let inputs = ["/tmp/a.mp4".to_string(), "/tmp/b.mp4".to_string(), "/tmp/end.mp4".to_string()];
        let args = concat_args_full(&inputs, Some("/tmp/wm.png"), true, "25", "/out.mp4", Some(&song()), true);
        let graph = arg_after(&args, "-filter_complex");
        assert!(
            graph.starts_with(
                "[0:v:0][0:a:0][1:v:0][1:a:0]concat=n=2:v=1:a=1[cv][ca];[cv][3:v]overlay=(W-w)/2:H-h-700[mv];\
                 [mv][ca][2:v:0][2:a:0]concat=n=2:v=1:a=1[outv][ga];[4:a:0]atrim"
            ),
            "{graph}"
        );
        // Without a watermark, or with one segment, nothing changes.
        assert_eq!(
            concat_args_full(&inputs, None, true, "25", "/out.mp4", None, true),
            concat_args_with(&inputs, None, true, "25", "/out.mp4", None)
        );
        let one = ["/tmp/a.mp4".to_string()];
        assert_eq!(
            concat_args_full(&one, Some("/tmp/wm.png"), true, "25", "/out.mp4", None, true),
            concat_args_with(&one, Some("/tmp/wm.png"), true, "25", "/out.mp4", None)
        );
    }

    #[test]
    fn an_image_segment_reads_its_unmarked_flag() {
        let segments: Vec<ExportSegment> = serde_json::from_str(r#"[{"kind":"image","png_base64":"AAAA","duration_seconds":2.0,"unmarked":true},{"kind":"image","png_base64":"AAAA","duration_seconds":2.0}]"#).unwrap();
        assert!(matches!(segments[0], ExportSegment::Image { unmarked: true, .. }));
        assert!(matches!(segments[1], ExportSegment::Image { unmarked: false, .. }));
    }

    #[test]
    fn music_path_must_be_a_sound_file() {
        let dir = std::env::temp_dir().join("sc_music_check");
        let _ = std::fs::create_dir_all(&dir);
        let ok = dir.join("song.MP3");
        std::fs::write(&ok, b"x").unwrap();
        assert!(check_music(&MusicTrack { path: ok.to_str().unwrap().into(), ..song() }).is_ok());
        let bad = dir.join("song.txt");
        std::fs::write(&bad, b"x").unwrap();
        assert!(check_music(&MusicTrack { path: bad.to_str().unwrap().into(), ..song() }).is_err());
        assert!(check_music(&MusicTrack { path: dir.join("missing.mp3").to_str().unwrap().into(), ..song() }).is_err());
        assert!(check_music(&MusicTrack { path: ok.to_str().unwrap().into(), volume: 2.0, ..song() }).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn mime_for_path_maps_sound_extensions() {
        assert_eq!(mime_for_path("/m/a.mp3"), "audio/mpeg");
        assert_eq!(mime_for_path("/m/a.M4A"), "audio/mp4");
        assert_eq!(mime_for_path("/m/a.aac"), "audio/aac");
        assert_eq!(mime_for_path("/m/a.wav"), "audio/wav");
    }

    #[test]
    fn concat_pass_forces_a_constant_output_rate() {
        let inputs = ["/tmp/a.mp4".to_string(), "/tmp/b.mp4".to_string()];
        for watermark in [None, Some("/tmp/wm.png")] {
            let args = concat_args(&inputs, watermark, false, "30000/1001", "/out.mp4");
            let n = args.len();
            assert_eq!(&args[n - 3..], ["-r", "30000/1001", "/out.mp4"], "watermark {watermark:?}");
        }
    }

    /// The untracked ffmpeg sidecar for this machine, if present.
    fn sidecar_ffmpeg() -> Option<PathBuf> {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries");
        let names: &[&str] = if cfg!(target_arch = "aarch64") {
            &["ffmpeg-aarch64-apple-darwin"]
        } else if cfg!(windows) {
            &["ffmpeg-x86_64-pc-windows-msvc.exe"]
        } else {
            &["ffmpeg-x86_64-apple-darwin"]
        };
        names.iter().map(|n| dir.join(n)).find(|p| p.exists())
    }

    fn run_ffmpeg_blocking(ffmpeg: &std::path::Path, args: &[String]) -> std::process::Output {
        let out = std::process::Command::new(ffmpeg).arg("-hide_banner").args(args).output().unwrap();
        assert!(out.status.success(), "ffmpeg {args:?} failed:\n{}", String::from_utf8_lossy(&out.stderr));
        out
    }

    fn probe_blocking(ffmpeg: &std::path::Path, path: &std::path::Path) -> video_frames::VideoProbe {
        let out = std::process::Command::new(ffmpeg)
            .args(["-hide_banner", "-i", path.to_str().unwrap()])
            .output()
            .unwrap();
        video_frames::parse_ffmpeg_probe(&String::from_utf8_lossy(&out.stderr)).expect("probe")
    }

    /// AVCLevelIndication from the MP4's avcC box (31 = level 3.1, 62 = 6.2).
    fn avc_level(mp4: &[u8]) -> u8 {
        let p = mp4.windows(4).position(|w| w == b"avcC").expect("no avcC box");
        mp4[p + 4 + 3]
    }

    /// End to end with the bundled ffmpeg: a text card plus two clips, exactly as
    /// export_playlist builds them. Before the fix a 29.97 fps source produced
    /// level 6.2 and a variable rate. Run with `cargo test -- --ignored`; set
    /// `SC_EXPORT_E2E_SOURCE=/path/game.mp4` to use a real recording (clips are
    /// cut at 10 minutes in) instead of a generated 29.97 fps test pattern.
    #[test]
    #[ignore = "needs the untracked ffmpeg sidecar in src-tauri/binaries"]
    fn export_with_text_card_stays_iphone_compatible() {
        let ffmpeg = sidecar_ffmpeg().expect("bundled ffmpeg missing in src-tauri/binaries");
        let dir = scratch("export_e2e");
        let p = |name: &str| dir.join(name).to_str().unwrap().to_string();

        let (src, base) = match std::env::var("SC_EXPORT_E2E_SOURCE") {
            Ok(path) => (path, 600.0),
            Err(_) => {
                run_ffmpeg_blocking(&ffmpeg, &[
                    "-y", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30000/1001",
                    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100",
                    "-t", "12", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
                    "-c:a", "aac", &p("src.mp4"),
                ].map(String::from));
                (p("src.mp4"), 0.0)
            }
        };
        image::RgbaImage::from_pixel(1280, 720, image::Rgba([0, 0, 0, 255]))
            .save(dir.join("card.png"))
            .unwrap();
        render_watermark_png(&dir.join("wm.png")).unwrap();

        let src_fps = probe_blocking(&ffmpeg, std::path::Path::new(&src)).fps;
        let rate = export_frame_rate(Some(src_fps));
        run_ffmpeg_blocking(&ffmpeg, &text_card_args(&p("card.png"), 2.0, &rate, &p("t1.mp4")));
        run_ffmpeg_blocking(&ffmpeg, &clip_segment_args(&src, base + 2.0, base + 5.0, None, &[], &[], false, &rate, &p("c1.mp4")));
        run_ffmpeg_blocking(&ffmpeg, &clip_segment_args(&src, base + 6.0, base + 9.0, None, &[], &[], false, &rate, &p("c2.mp4")));
        let inputs = [p("t1.mp4"), p("c1.mp4"), p("c2.mp4")];
        run_ffmpeg_blocking(&ffmpeg, &concat_args(&inputs, Some(&p("wm.png")), false, &rate, &p("out.mp4")));

        let level = avc_level(&std::fs::read(dir.join("out.mp4")).unwrap());
        assert!(level <= 42, "H.264 level {level} (iPhones refuse anything above 42 = 4.2)");
        let fps = probe_blocking(&ffmpeg, &dir.join("out.mp4")).fps;
        let want = src_fps.min(60.0);
        assert!((fps - want).abs() < 0.01, "output rate {fps}, want the source's {want}");
        eprintln!("source {src_fps} fps -> rate {rate}: output level {level}, {fps} fps");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// End to end with the bundled ffmpeg: a clip with a timed overlay. The
    /// white box must be in the frame inside its window and gone outside it,
    /// the transparent area must stay footage, and the overlaid segment must
    /// keep the iPhone-safe level through the concat pass. Run with
    /// `cargo test -- --ignored`.
    #[test]
    #[ignore = "needs the untracked ffmpeg sidecar in src-tauri/binaries"]
    fn export_with_clip_overlay_burns_the_png_in() {
        let ffmpeg = sidecar_ffmpeg().expect("bundled ffmpeg missing in src-tauri/binaries");
        let dir = scratch("export_overlay_e2e");
        let p = |name: &str| dir.join(name).to_str().unwrap().to_string();

        // lavfi can't be seeked, so the source is a file: 6 s of black with a tone.
        run_ffmpeg_blocking(&ffmpeg, &[
            "-y", "-f", "lavfi", "-i", "color=black:s=1280x720:r=25",
            "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100",
            "-t", "6", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
            "-c:a", "aac", &p("src.mp4"),
        ].map(String::from));

        let mut ov = image::RgbaImage::from_pixel(1280, 720, image::Rgba([0, 0, 0, 0]));
        for y in 36..136 {
            for x in 40..440 {
                ov.put_pixel(x, y, image::Rgba([255, 255, 255, 255]));
            }
        }
        ov.save(dir.join("ov.png")).unwrap();
        render_watermark_png(&dir.join("wm.png")).unwrap();

        let src = p("src.mp4");
        run_ffmpeg_blocking(
            &ffmpeg,
            &clip_segment_args(&src, 0.0, 4.0, None, &[overlay(&p("ov.png"), 1.0, 2.0)], &[], false, "25", &p("c1.mp4")),
        );

        let pixel = |at: &str, x: u32, y: u32| -> [u8; 3] {
            let frame = p(&format!("f{at}.png"));
            run_ffmpeg_blocking(&ffmpeg, &["-y", "-ss", at, "-i", &p("c1.mp4"), "-frames:v", "1", &frame].map(String::from));
            image::open(&frame).unwrap().to_rgb8().get_pixel(x, y).0
        };
        let inside = pixel("1.5", 100, 80);
        assert!(inside.iter().all(|c| *c > 200), "overlay missing inside its window: {inside:?}");
        let after = pixel("3.0", 100, 80);
        assert!(after.iter().all(|c| *c < 40), "overlay still there after its window: {after:?}");
        let clear = pixel("1.5", 800, 500);
        assert!(clear.iter().all(|c| *c < 40), "the transparent area must stay footage: {clear:?}");

        let inputs = [p("c1.mp4")];
        run_ffmpeg_blocking(&ffmpeg, &concat_args(&inputs, Some(&p("wm.png")), false, "25", &p("out.mp4")));
        let level = avc_level(&std::fs::read(dir.join("out.mp4")).unwrap());
        assert!(level <= 42, "H.264 level {level} (iPhones refuse anything above 42 = 4.2)");

        image::RgbaImage::from_pixel(1080, 1920, image::Rgba([0, 0, 0, 0])).save(dir.join("ov9.png")).unwrap();
        run_ffmpeg_blocking(
            &ffmpeg,
            &clip_segment_args(&src, 0.0, 2.0, Some(&[]), &[overlay(&p("ov9.png"), 0.0, 2.0)], &[], true, "25", &p("c9.mp4")),
        );
        assert!(std::fs::metadata(dir.join("c9.mp4")).unwrap().len() > 4096, "9:16 overlaid segment is empty");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 8 s whose brightness rises steadily (so the brightness tells the source second), with a tone.
    fn ramp_source(ffmpeg: &std::path::Path, out: &str) {
        run_ffmpeg_blocking(ffmpeg, &[
            "-y", "-f", "lavfi", "-i", "color=c=white:s=1280x720:r=25",
            "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100",
            "-vf", "fade=t=in:st=0:d=8", "-t", "8", "-c:v", "libx264", "-preset", "ultrafast",
            "-pix_fmt", "yuv420p", "-c:a", "aac", out,
        ].map(String::from));
    }

    fn white_box_png(path: &std::path::Path) {
        let mut ov = image::RgbaImage::from_pixel(1280, 720, image::Rgba([0, 0, 0, 0]));
        for y in 36..136 {
            for x in 40..440 {
                ov.put_pixel(x, y, image::Rgba([255, 255, 255, 255]));
            }
        }
        ov.save(path).unwrap();
    }

    /// The poster of a clip the coach drew on: the drawing burned into the
    /// frame, on the export's 16:9 at 640×360, a 4:3 source letterboxed like
    /// the export. Run with `cargo test -- --ignored poster`.
    #[test]
    #[ignore = "needs the untracked ffmpeg sidecar in src-tauri/binaries"]
    fn clip_poster_with_a_drawing_shows_it_on_the_exports_frame() {
        let ffmpeg = sidecar_ffmpeg().expect("bundled ffmpeg missing in src-tauri/binaries");
        let dir = scratch("poster_drawing_e2e");
        let p = |name: &str| dir.join(name).to_str().unwrap().to_string();
        run_ffmpeg_blocking(&ffmpeg, &[
            "-y", "-f", "lavfi", "-i", "color=black:s=960x720:r=25", "-t", "4",
            "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", &p("src.mp4"),
        ].map(String::from));
        white_box_png(&dir.join("draw.png"));

        run_ffmpeg_blocking(&ffmpeg, &clip_poster_args(2.0, &p("src.mp4"), Some(&p("draw.png")), &p("drawn.jpg")));
        let drawn = image::open(dir.join("drawn.jpg")).unwrap().to_rgb8();
        assert_eq!(drawn.dimensions(), (640, 360));
        // The box spans 40..440 × 36..136 of the 1280×720 drawing: 20..220 × 18..68 here.
        let inside = drawn.get_pixel(50, 40).0;
        assert!(inside.iter().all(|c| *c > 200), "the drawing is missing: {inside:?}");
        let footage = drawn.get_pixel(400, 300).0;
        assert!(footage.iter().all(|c| *c < 40), "outside the drawing the frame must stay footage: {footage:?}");

        run_ffmpeg_blocking(&ffmpeg, &clip_poster_args(2.0, &p("src.mp4"), None, &p("plain.jpg")));
        assert_eq!(image::open(dir.join("plain.jpg")).unwrap().to_rgb8().dimensions(), (640, 480), "a plain poster keeps the source's shape");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The mean of the pixel's channels at `at` seconds.
    fn luma_at(ffmpeg: &std::path::Path, dir: &std::path::Path, file: &str, at: f64, x: u32, y: u32) -> f64 {
        let stem = std::path::Path::new(file).file_stem().unwrap().to_string_lossy().to_string();
        let frame = dir.join(format!("luma_{stem}_{at}_{x}.png"));
        run_ffmpeg_blocking(ffmpeg, &["-y".into(), "-ss".into(), format!("{at}"), "-i".into(), file.to_string(),
            "-frames:v".into(), "1".into(), frame.to_str().unwrap().to_string()]);
        let px = image::open(&frame).unwrap().to_rgb8().get_pixel(x, y).0;
        (px[0] as f64 + px[1] as f64 + px[2] as f64) / 3.0
    }

    /// The loudest sample between `ss` and `ss + t`, in dB (-inf for silence).
    fn volume_db(ffmpeg: &std::path::Path, file: &str, ss: f64, t: f64) -> f64 {
        let out = run_ffmpeg_blocking(ffmpeg, &["-ss".into(), format!("{ss}"), "-t".into(), format!("{t}"), "-i".into(), file.to_string(),
            "-vn".into(), "-af".into(), "volumedetect".into(), "-f".into(), "null".into(), "-".into()]);
        let err = String::from_utf8_lossy(&out.stderr);
        let v = err.split("max_volume:").nth(1).expect("no volumedetect output").trim_start();
        let v = v.split(" dB").next().unwrap().trim();
        if v == "-inf" { f64::NEG_INFINITY } else { v.parse().unwrap() }
    }

    fn frame_count(ffmpeg: &std::path::Path, file: &str) -> u64 {
        let out = run_ffmpeg_blocking(ffmpeg, &["-i".into(), file.to_string(), "-f".into(), "null".into(), "-".into()]);
        let err = String::from_utf8_lossy(&out.stderr);
        let tail = err.rsplit("frame=").next().unwrap().trim_start();
        tail.split(|c: char| !c.is_ascii_digit()).next().unwrap().parse().unwrap()
    }

    /// End to end with the bundled ffmpeg: a source without sound gets silence, a clip's level is lowered, and a
    /// song mixed under the joined video fades in and keeps the video's length.
    #[test]
    #[ignore = "needs the untracked ffmpeg sidecar in src-tauri/binaries"]
    fn export_with_music_quiet_clips_and_a_silent_source() {
        let ffmpeg = sidecar_ffmpeg().expect("bundled ffmpeg missing in src-tauri/binaries");
        let dir = scratch("export_music_e2e");
        let p = |name: &str| dir.join(name).to_str().unwrap().to_string();
        ramp_source(&ffmpeg, &p("src.mp4"));
        // A recording without a sound stream.
        run_ffmpeg_blocking(&ffmpeg, &[
            "-y", "-f", "lavfi", "-i", "color=c=gray:s=1280x720:r=25", "-t", "4",
            "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", &p("mute.mp4"),
        ].map(String::from));
        assert!(!probe_blocking(&ffmpeg, &dir.join("mute.mp4")).has_audio);
        assert!(probe_blocking(&ffmpeg, &dir.join("src.mp4")).has_audio);
        // A song: a lower tone, 10 s.
        run_ffmpeg_blocking(&ffmpeg, &["-y", "-f", "lavfi", "-i", "sine=frequency=220:sample_rate=44100", "-t", "10", &p("song.m4a")].map(String::from));

        let loud = SegmentAudio::default();
        run_ffmpeg_blocking(&ffmpeg, &clip_segment_args_full(&p("src.mp4"), 1.0, 3.0, None, &[], &[], false, "25", &p("a.mp4"), false, loud));
        run_ffmpeg_blocking(&ffmpeg, &clip_segment_args_full(&p("src.mp4"), 1.0, 3.0, None, &[], &[], false, "25", &p("q.mp4"), false, SegmentAudio { volume: Some(0.1), silent: false, ..Default::default() }));
        run_ffmpeg_blocking(&ffmpeg, &clip_segment_args_full(&p("mute.mp4"), 0.0, 2.0, None, &[], &[], false, "25", &p("m.mp4"), false, SegmentAudio { volume: None, silent: true, ..Default::default() }));
        assert!(volume_db(&ffmpeg, &p("q.mp4"), 0.3, 1.2) < volume_db(&ffmpeg, &p("a.mp4"), 0.3, 1.2) - 15.0, "a tenth of the level is about 20 dB down");
        assert!(volume_db(&ffmpeg, &p("m.mp4"), 0.2, 1.5) < -60.0, "the soundless source is silent, not missing");

        let music = MusicTrack { path: p("song.m4a"), start_seconds: 1.0, play_seconds: 6.0, volume: 0.8, fade_in_seconds: 1.0, fade_out_seconds: 1.0, delay_seconds: 0.0 };
        run_ffmpeg_blocking(&ffmpeg, &concat_args_with(&[p("a.mp4"), p("m.mp4"), p("q.mp4")], None, false, "25", &p("out.mp4"), Some(&music)));
        let ms = probe_blocking(&ffmpeg, &dir.join("out.mp4")).duration_ms as f64;
        assert!((ms - 6000.0).abs() <= 80.0, "the song keeps the video's length, got {ms} ms");
        assert!(volume_db(&ffmpeg, &p("out.mp4"), 2.5, 1.0) > -40.0, "the song plays under the soundless clip");
        // Under silent clips the song is the only sound: it rises over its first second.
        run_ffmpeg_blocking(&ffmpeg, &concat_args_with(&[p("m.mp4"), p("m.mp4"), p("m.mp4")], None, false, "25", &p("only.mp4"), Some(&music)));
        assert!(volume_db(&ffmpeg, &p("only.mp4"), 0.0, 0.1) < volume_db(&ffmpeg, &p("only.mp4"), 2.5, 1.0) - 10.0, "it fades in");
        assert!(volume_db(&ffmpeg, &p("only.mp4"), 5.9, 0.1) < volume_db(&ffmpeg, &p("only.mp4"), 2.5, 1.0) - 10.0, "and out");
        // Put 2 s into the video and cut to 3 s: silence before it, the song from 2 s, silence again after 5 s.
        let later = MusicTrack { play_seconds: 3.0, delay_seconds: 2.0, fade_in_seconds: 0.0, fade_out_seconds: 0.0, ..music };
        run_ffmpeg_blocking(&ffmpeg, &concat_args_with(&[p("m.mp4"), p("m.mp4"), p("m.mp4")], None, false, "25", &p("later.mp4"), Some(&later)));
        assert!(volume_db(&ffmpeg, &p("later.mp4"), 0.2, 1.5) < -60.0, "nothing before the song starts");
        assert!(volume_db(&ffmpeg, &p("later.mp4"), 2.3, 2.4) > -40.0, "the song from 2 s");
        assert!(volume_db(&ffmpeg, &p("later.mp4"), 5.2, 0.6) < -60.0, "nothing after it's cut");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// End to end with the bundled ffmpeg: which point of the source lands where in a 9:16 export with a pan, a zoom
    /// and slow motion, against the preview's own maths (preview-stage.tsx: crop-path.ts's window, then
    /// highlight-zoom.ts's zoomOffset). The source's colours say where each pixel came from (red = x, green = y).
    /// Run with `cargo test -- --ignored zoom_lands`.
    #[test]
    #[ignore = "needs the untracked ffmpeg sidecar in src-tauri/binaries"]
    fn export_zoom_lands_where_the_preview_shows_it() {
        let ffmpeg = sidecar_ffmpeg().expect("bundled ffmpeg missing in src-tauri/binaries");
        let dir = scratch("export_zoom_lands");
        let p = |name: &str| dir.join(name).to_str().unwrap().to_string();
        run_ffmpeg_blocking(&ffmpeg, &[
            "-y", "-f", "lavfi", "-i", "nullsrc=s=1280x720:r=25:d=6,geq=r='X*255/W':g='Y*255/H':b=128",
            "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100:d=6", "-map", "0:v", "-map", "1:a",
            "-c:v", "libx264", "-preset", "ultrafast", "-qp", "0", "-pix_fmt", "yuv444p", "-t", "6", &p("src.mp4"),
        ].map(String::from));
        let cx = 0.3;
        let kfs = [CropKf { t: 0.0, cx }];
        let zoom = ZoomKf { from: 1.0, to: 3.0, scale: 2.0, x: 0.7, y: 0.25, ..Default::default() };
        // Slow motion over 3.5–4.5 s at ½×: the zoom is done by then; a second zoom inside it checks the clock there.
        let slow_zoom = ZoomKf { from: 3.6, to: 4.4, scale: 1.5, x: 0.2, y: 0.8, ..Default::default() };
        let pieces = [
            ClipPiece { from_seconds: 0.0, to_seconds: 3.5, speed: 1.0, hold_seconds: 0.0, ..Default::default() },
            ClipPiece { from_seconds: 3.5, to_seconds: 4.5, speed: 0.5, hold_seconds: 0.0, ..Default::default() },
            ClipPiece { from_seconds: 4.5, to_seconds: 6.0, speed: 1.0, hold_seconds: 0.0, ..Default::default() },
        ];
        // Through a filter file, as a long graph goes on Windows (spill_long_filters); the pixels must match the preview.
        let args = clip_segment_args_zoomed(&p("src.mp4"), 0.0, 6.0, Some(&kfs), &[], &pieces, true, "25", &p("out.mp4"), false, SegmentAudio::default(), &[zoom, slow_zoom]);
        let args = spill_long_filters(args, &dir.join("graph.txt"), 0).unwrap();
        assert!(args.iter().any(|a| a == "-/filter_complex"));
        run_ffmpeg_blocking(&ffmpeg, &args);
        // The source point at output fraction (u, v), rendered second `at`.
        let probe = |at: f64, u: f64, v: f64| -> (f64, f64) {
            let x = (u * 1080.0).round() as i64;
            let y = (v * 1920.0).round() as i64;
            let out = run_ffmpeg_blocking(&ffmpeg, &[
                "-ss", &format!("{at:.3}"), "-i", &p("out.mp4"), "-frames:v", "1",
                "-vf", &format!("crop=8:8:{}:{},scale=1:1", (x - 4).max(0), (y - 4).max(0)), "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
            ].map(String::from));
            (out.stdout[0] as f64 / 255.0, out.stdout[1] as f64 / 255.0)
        };
        // The preview's maths: the 9:16 window over the 16:9 frame, then the zoom over the window.
        let window_w = (720.0 * 9.0 / 16.0) / 1280.0; // fraction of the source's width
        let window_l = (cx - window_w / 2.0).clamp(0.0, 1.0 - window_w);
        let expect = |z: f64, fx: f64, fy: f64, u: f64, v: f64| -> (f64, f64) {
            let ox = (fx * z - 0.5).clamp(0.0, z - 1.0);
            let oy = (fy * z - 0.5).clamp(0.0, z - 1.0);
            let (wu, wv) = ((ox + u) / z, (oy + v) / z); // where in the window
            (window_l + wu * window_w, wv)
        };
        let close = |got: (f64, f64), want: (f64, f64), what: &str| {
            assert!((got.0 - want.0).abs() < 0.02 && (got.1 - want.1).abs() < 0.02, "{what}: got {got:?}, the preview shows {want:?}");
        };
        for (u, v) in [(0.5, 0.5), (0.2, 0.3), (0.8, 0.7)] {
            close(probe(0.5, u, v), expect(1.0, 0.5, 0.5, u, v), "before the zoom");
            close(probe(2.0, u, v), expect(2.0, 0.7, 0.25, u, v), "fully zoomed");
            // Rendered 4.5 s is source 4.0 s (slowed from 3.5): inside the second zoom, fully in.
            close(probe(4.5, u, v), expect(1.5, 0.2, 0.8, u, v), "zoomed inside slow motion");
            // Rendered 6.2 s is source 5.7 s: no zoom.
            close(probe(6.2, u, v), expect(1.0, 0.5, 0.5, u, v), "after both");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// End to end with the bundled ffmpeg: a 2× zoom on the left half of a half red, half blue picture shows only red
    /// while it's in, both halves before it. Run with `cargo test -- --ignored zoom`.
    #[test]
    #[ignore = "needs the untracked ffmpeg sidecar in src-tauri/binaries"]
    fn export_with_a_zoom_enlarges_around_its_point() {
        let ffmpeg = sidecar_ffmpeg().expect("bundled ffmpeg missing in src-tauri/binaries");
        let dir = scratch("export_zoom_e2e");
        let p = |name: &str| dir.join(name).to_str().unwrap().to_string();
        run_ffmpeg_blocking(&ffmpeg, &[
            "-y", "-f", "lavfi", "-i", "color=c=red:s=640x720:r=25:d=4", "-f", "lavfi", "-i", "color=c=blue:s=640x720:r=25:d=4",
            "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100:d=4",
            "-filter_complex", "[0:v][1:v]hstack[v]", "-map", "[v]", "-map", "2:a",
            "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-t", "4", &p("halves.mp4"),
        ].map(String::from));
        let zoom = [ZoomKf { from: 1.0, to: 3.0, scale: 2.0, x: 0.25, y: 0.5, ..Default::default() }];
        // The -vf form through a filter file (spill_long_filters), as on Windows.
        let args = clip_segment_args_zoomed(&p("halves.mp4"), 0.0, 4.0, None, &[], &[], false, "25", &p("z.mp4"), false, SegmentAudio::default(), &zoom);
        let args = spill_long_filters(args, &dir.join("graph.txt"), 0).unwrap();
        assert!(args.iter().any(|a| a == "-/vf"));
        run_ffmpeg_blocking(&ffmpeg, &args);
        // The right edge's colour, as one averaged pixel (r, g, b), at a time.
        let right_edge = |at: f64| -> (u8, u8, u8) {
            let out = run_ffmpeg_blocking(&ffmpeg, &[
                "-ss", &format!("{at:.2}"), "-i", &p("z.mp4"), "-frames:v", "1",
                "-vf", "crop=64:ih:iw-64:0,scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
            ].map(String::from));
            (out.stdout[0], out.stdout[1], out.stdout[2])
        };
        let before = right_edge(0.4);
        let during = right_edge(2.0);
        let after = right_edge(3.6);
        assert!(before.2 > 180 && before.0 < 80, "blue at the right before the zoom: {before:?}");
        assert!(during.0 > 180 && during.2 < 80, "only the red half while zoomed in on it: {during:?}");
        assert!(after.2 > 180, "blue again after it: {after:?}");
        assert_eq!(probe_blocking(&ffmpeg, &dir.join("z.mp4")).width, 1280);

        // A zoom dragged to the clip's end holds to the cut: still in on the last frame (eased, it would be about 1×
        // there and show the blue half). One over the whole clip is in from the first frame.
        let held = [ZoomKf { from: 2.0, to: 4.0, scale: 2.0, x: 0.25, y: 0.5, hold_out: true, ..Default::default() }];
        run_ffmpeg_blocking(&ffmpeg, &clip_segment_args_zoomed(&p("halves.mp4"), 0.0, 4.0, None, &[], &[], false, "25", &p("z.mp4"), false, SegmentAudio::default(), &held));
        let last = right_edge(3.96);
        assert!(last.0 > 180 && last.2 < 80, "still zoomed in on the last frame: {last:?}");
        let whole = [ZoomKf { from: 0.0, to: 4.0, scale: 2.0, x: 0.25, y: 0.5, hold_in: true, hold_out: true }];
        run_ffmpeg_blocking(&ffmpeg, &clip_segment_args_zoomed(&p("halves.mp4"), 0.0, 4.0, None, &[], &[], false, "25", &p("z.mp4"), false, SegmentAudio::default(), &whole));
        let (first, last) = (right_edge(0.0), right_edge(3.96));
        assert!(first.0 > 180 && first.2 < 80, "zoomed in from the first frame: {first:?}");
        assert!(last.0 > 180 && last.2 < 80, "and to the last: {last:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_looped_overlay_repeats_until_its_window_ends() {
        let ov = OverlayInput { png: "/tmp/ov_%03d.png", looped: true, from: 1.0, to: 4.999 };
        let args = clip_segment_args("/v.mp4", 0.0, 8.0, None, &[ov], &[], false, "25", "/o.mp4").join(" ");
        assert!(args.contains("-stream_loop -1 -framerate 25 -itsoffset 0.990 -t 4.099 -i /tmp/ov_%03d.png -filter_complex"), "{args}");
    }

    /// A moving overlay during a hold: it changes while the footage stands
    /// still, comes round again after a loop, and neither outlasts its window
    /// nor lengthens the clip.
    #[test]
    #[ignore = "needs the untracked ffmpeg sidecar in src-tauri/binaries"]
    fn export_with_a_looped_overlay_moves_during_the_hold() {
        let ffmpeg = sidecar_ffmpeg().expect("bundled ffmpeg missing in src-tauri/binaries");
        let dir = scratch("export_loop_e2e");
        let p = |name: &str| dir.join(name).to_str().unwrap().to_string();
        ramp_source(&ffmpeg, &p("src.mp4"));
        // A one second loop: the box for the first half, nothing for the second.
        for n in 0..25 {
            let path = dir.join(format!("l_{n:03}.png"));
            if n < 13 { white_box_png(&path) } else { image::RgbaImage::new(1280, 720).save(&path).unwrap() }
        }
        let pattern = p("l_%03d.png");
        let ov = OverlayInput { png: &pattern, looped: true, from: 1.0, to: 3.999 };
        let c1 = p("c1.mp4");
        run_ffmpeg_blocking(&ffmpeg, &clip_segment_args(
            &p("src.mp4"), 2.0, 6.0, None, &[ov], &[piece(0.0, 1.0, 1.0, 3.0), piece(1.0, 4.0, 1.0, 0.0)], false, "25", &c1,
        ));
        assert_eq!(frame_count(&ffmpeg, &c1), 175, "a 4 s clip with a 3 s hold");
        let boxed = |at: f64| luma_at(&ffmpeg, &dir, &c1, at, 100, 80) > 200.0;
        assert!(boxed(1.2) && !boxed(1.8) && boxed(2.2) && !boxed(2.8) && boxed(3.2), "the loop repeats during the hold");
        assert!(!boxed(0.2) && !boxed(4.2), "and only then");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A drawing that comes one by one is many overlays end to end: no frame
    /// at a seam is without one, at 30 fps too, where frames fall on thirds.
    #[test]
    #[ignore = "needs the untracked ffmpeg sidecar in src-tauri/binaries"]
    fn export_with_overlays_end_to_end_leaves_no_frame_bare() {
        let ffmpeg = sidecar_ffmpeg().expect("bundled ffmpeg missing in src-tauri/binaries");
        let dir = scratch("export_seams_e2e");
        let p = |name: &str| dir.join(name).to_str().unwrap().to_string();
        ramp_source(&ffmpeg, &p("src.mp4"));
        white_box_png(&dir.join("still.png"));
        for n in 0..14 {
            white_box_png(&dir.join(format!("l_{n:03}.png")));
        }
        let (still, pattern) = (p("still.png"), p("l_%03d.png"));
        let seams = [1.0, 1.52, 5.0 / 3.0, 1.96667, 7.0 / 3.0, 2.8, 2.999];
        let overlays: Vec<OverlayInput> = seams
            .windows(2)
            .enumerate()
            .map(|(k, w)| OverlayInput { png: if k % 2 == 0 { &pattern } else { &still }, looped: k % 2 == 0, from: w[0], to: w[1] })
            .collect();
        for rate in ["25", "30"] {
            let out = p(&format!("c{rate}.mp4"));
            run_ffmpeg_blocking(&ffmpeg, &clip_segment_args(
                &p("src.mp4"), 2.0, 6.0, None, &overlays, &[piece(0.0, 1.0, 1.0, 2.0), piece(1.0, 4.0, 1.0, 0.0)], false, rate, &out,
            ));
            let fps: f64 = rate.parse().unwrap();
            for n in (fps as usize)..(3 * fps as usize) {
                let at = (n as f64 + 0.25) / fps - 0.5 / fps;
                assert!(luma_at(&ffmpeg, &dir, &out, at.max(1.0), 100, 80) > 200.0, "frame {n} at {rate} fps is bare");
            }
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    #[ignore = "needs the untracked ffmpeg sidecar in src-tauri/binaries"]
    fn export_with_a_hold_freezes_the_frame_and_silences_the_audio() {
        let ffmpeg = sidecar_ffmpeg().expect("bundled ffmpeg missing in src-tauri/binaries");
        let dir = scratch("export_hold_e2e");
        let p = |name: &str| dir.join(name).to_str().unwrap().to_string();
        ramp_source(&ffmpeg, &p("src.mp4"));
        white_box_png(&dir.join("draw.png"));
        render_watermark_png(&dir.join("wm.png")).unwrap();
        let src = p("src.mp4");
        run_ffmpeg_blocking(&ffmpeg, &clip_segment_args(
            &src, 2.0, 6.0, None, &[overlay(&p("draw.png"), 1.0, 2.999)],
            &[piece(0.0, 1.0, 1.0, 2.0), piece(1.0, 4.0, 1.0, 0.0)], false, "25", &p("c1.mp4"),
        ));
        run_ffmpeg_blocking(&ffmpeg, &clip_segment_args(&src, 2.0, 6.0, None, &[], &[], false, "25", &p("r.mp4")));
        let (c1, r) = (p("c1.mp4"), p("r.mp4"));

        let ms = probe_blocking(&ffmpeg, &dir.join("c1.mp4")).duration_ms as f64;
        assert!((ms - 6000.0).abs() <= 60.0, "a 4 s clip with a 2 s hold lasts 6 s, got {ms} ms");
        assert_eq!(frame_count(&ffmpeg, &c1), 150);

        let l = |file: &str, at: f64| luma_at(&ffmpeg, &dir, file, at, 800, 500);
        assert!((l(&c1, 1.5) - l(&c1, 2.5)).abs() <= 4.0, "the frame holds still during the hold");
        assert!(l(&c1, 3.5) - l(&c1, 2.5) >= 10.0, "the picture moves again after the hold");
        assert!((l(&c1, 3.5) - l(&r, 1.5)).abs() <= 6.0, "after the hold the clip goes on where it stopped");
        assert!((l(&c1, 0.5) - l(&r, 0.5)).abs() <= 6.0);

        let boxed = |at: f64| luma_at(&ffmpeg, &dir, &c1, at, 100, 80) > 200.0;
        assert!(boxed(1.5) && boxed(2.5), "the drawing shows during the hold");
        assert!(!boxed(0.5) && !boxed(3.5), "and only then");

        assert!(volume_db(&ffmpeg, &c1, 1.1, 1.8) < -60.0, "the hold is silent");
        assert!(volume_db(&ffmpeg, &c1, 0.2, 0.6) > -30.0);
        assert!(volume_db(&ffmpeg, &c1, 3.2, 2.5) > -30.0);

        assert!(avc_level(&std::fs::read(dir.join("c1.mp4")).unwrap()) <= 42);
        run_ffmpeg_blocking(&ffmpeg, &concat_args(&[c1.clone()], Some(&p("wm.png")), false, "25", &p("out.mp4")));
        let level = avc_level(&std::fs::read(dir.join("out.mp4")).unwrap());
        assert!(level <= 42, "H.264 level {level} (iPhones refuse anything above 42 = 4.2)");

        image::RgbaImage::from_pixel(1080, 1920, image::Rgba([0, 0, 0, 0])).save(dir.join("ov9.png")).unwrap();
        run_ffmpeg_blocking(&ffmpeg, &clip_segment_args(
            &src, 0.0, 2.0, Some(&[]), &[overlay(&p("ov9.png"), 1.0, 3.999)],
            &[piece(0.0, 1.0, 1.0, 3.0), piece(1.0, 2.0, 1.0, 0.0)], true, "25", &p("c9.mp4"),
        ));
        assert!(std::fs::metadata(dir.join("c9.mp4")).unwrap().len() > 4096, "9:16 held segment is empty");
        let ms9 = probe_blocking(&ffmpeg, &dir.join("c9.mp4")).duration_ms as f64;
        assert!((ms9 - 5000.0).abs() <= 60.0, "9:16 with a 3 s hold lasts 5 s, got {ms9} ms");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    #[ignore = "needs the untracked ffmpeg sidecar in src-tauri/binaries"]
    fn export_with_slow_motion_stretches_and_keeps_the_mapping() {
        let ffmpeg = sidecar_ffmpeg().expect("bundled ffmpeg missing in src-tauri/binaries");
        let dir = scratch("export_slow_e2e");
        let p = |name: &str| dir.join(name).to_str().unwrap().to_string();
        ramp_source(&ffmpeg, &p("src.mp4"));
        let src = p("src.mp4");
        run_ffmpeg_blocking(&ffmpeg, &clip_segment_args(&src, 2.0, 6.0, None, &[], &[], false, "25", &p("r.mp4")));
        run_ffmpeg_blocking(&ffmpeg, &clip_segment_args(
            &src, 2.0, 6.0, None, &[],
            &[piece(0.0, 1.0, 1.0, 0.0), piece(1.0, 2.0, 0.5, 0.0), piece(2.0, 4.0, 1.0, 0.0)], false, "25", &p("half.mp4"),
        ));
        run_ffmpeg_blocking(&ffmpeg, &clip_segment_args(
            &src, 2.0, 6.0, None, &[],
            &[piece(0.0, 1.0, 1.0, 0.0), piece(1.0, 1.5, 0.25, 0.0), piece(1.5, 4.0, 1.0, 0.0)], false, "25", &p("quarter.mp4"),
        ));
        let (r, half, quarter) = (p("r.mp4"), p("half.mp4"), p("quarter.mp4"));
        let l = |file: &str, at: f64| luma_at(&ffmpeg, &dir, file, at, 800, 500);

        let ms = probe_blocking(&ffmpeg, &dir.join("half.mp4")).duration_ms as f64;
        assert!((ms - 5000.0).abs() <= 120.0, "a second at half speed adds a second, got {ms} ms");
        assert!((l(&half, 2.0) - l(&r, 1.5)).abs() <= 6.0, "inside the section the picture runs at half speed");
        assert!((l(&half, 4.0) - l(&r, 3.0)).abs() <= 6.0, "after it the clip is back in step");
        assert!(volume_db(&ffmpeg, &half, 1.2, 1.6) > -30.0, "the slowed sound is still there");

        let ms = probe_blocking(&ffmpeg, &dir.join("quarter.mp4")).duration_ms as f64;
        assert!((ms - 5500.0).abs() <= 160.0, "half a second at quarter speed adds 1.5 s, got {ms} ms");
        assert!((l(&quarter, 2.0) - l(&r, 1.25)).abs() <= 6.0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    #[ignore = "needs the untracked ffmpeg sidecar in src-tauri/binaries"]
    fn export_eases_into_slow_motion_and_mutes_it() {
        // A highlight's slow motion: 1×, an ease into ½×, ½× without sound, an ease out, 1×.
        let ffmpeg = sidecar_ffmpeg().expect("bundled ffmpeg missing in src-tauri/binaries");
        let dir = scratch("export_ease_e2e");
        let p = |name: &str| dir.join(name).to_str().unwrap().to_string();
        ramp_source(&ffmpeg, &p("src.mp4"));
        let src = p("src.mp4");
        run_ffmpeg_blocking(&ffmpeg, &clip_segment_args(&src, 2.0, 6.0, None, &[], &[], false, "25", &p("r.mp4")));
        let pieces = [
            piece(0.0, 1.0, 1.0, 0.0),
            ClipPiece { from_seconds: 1.0, to_seconds: 1.3, speed: 1.0, speed_to: Some(0.5), hold_seconds: 0.0, muted: true },
            ClipPiece { from_seconds: 1.3, to_seconds: 2.2, speed: 0.5, hold_seconds: 0.0, muted: true, ..Default::default() },
            ClipPiece { from_seconds: 2.2, to_seconds: 2.5, speed: 0.5, speed_to: Some(1.0), hold_seconds: 0.0, muted: true },
            piece(2.5, 4.0, 1.0, 0.0),
        ];
        let audio = SegmentAudio { pitch_slow: true, ..Default::default() };
        run_ffmpeg_blocking(&ffmpeg, &clip_segment_args_zoomed(&src, 2.0, 6.0, None, &[], &pieces, false, "25", &p("eased.mp4"), false, audio, &[]));
        let (r, eased) = (p("r.mp4"), p("eased.mp4"));
        let l = |file: &str, at: f64| luma_at(&ffmpeg, &dir, file, at, 800, 500);
        // Where source second `t` of the segment lands in the output.
        let out_of = |t: f64| {
            let mut out = 0.0;
            for q in &pieces {
                if t <= q.to_seconds {
                    return out + q.out_at(t.max(q.from_seconds) - q.from_seconds);
                }
                out += q.output();
            }
            out
        };

        let want = pieces_output_duration(&pieces) * 1000.0;
        let ms = probe_blocking(&ffmpeg, &dir.join("eased.mp4")).duration_ms as f64;
        assert!((ms - want).abs() <= 80.0, "as long as the pieces say: {ms} ms, want {want:.0}");
        for t in [0.5, 1.15, 1.8, 2.35, 3.5] {
            assert!((l(&eased, out_of(t)) - l(&r, t)).abs() <= 6.0, "source second {t} shows where the time map puts it");
        }
        assert!(volume_db(&ffmpeg, &eased, out_of(0.2), out_of(0.8) - out_of(0.2)) > -30.0, "sound before the slow motion");
        assert!(volume_db(&ffmpeg, &eased, out_of(1.4), out_of(2.1) - out_of(1.4)) < -60.0, "no sound while it's slow");
        assert!(volume_db(&ffmpeg, &eased, out_of(2.7), out_of(3.8) - out_of(2.7)) > -30.0, "the sound back after it");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
