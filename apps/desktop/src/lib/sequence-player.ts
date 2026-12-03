/**
 * Plays a highlight's sequence (packages/shared/lib/highlight-sequence.ts)
 * on the page: clips from one or more game videos, slow sections, frames held
 * for drawings and cards, as one run of time with one playhead.
 *
 * One <video> does all of it by default: WebKit purges paused frames to black
 * under memory pressure, and extra live decoders are how the page gets there
 * (release-video.ts). A cut to another place is a seek, a cut to another game
 * is a new source; until the first frame from the new place is on screen the
 * player is in "bridge", time stands still, and the stage shows a still of
 * that frame instead (preview-stage.tsx). The two halves of a split clip play
 * straight through. A card covers the video, so the next clip is seeked to
 * under it and starts at once.
 *
 * With a second element (`videos.length === 2`, measured in the sequence lab)
 * the next cut is seeked to on the element that isn't showing and the two
 * swap at the cut.
 *
 * Out points follow the frames on screen (requestVideoFrameCallback), never
 * timeupdate, which comes about four times a second in WKWebView.
 */
import { cutGain, isSeamless, locate, nextPlaySpan, sourceAt, type Sequence, type Span } from "@scoutable/shared/lib/highlight-sequence";
import { PlayheadClock } from "@scoutable/shared/lib/playhead-clock";

export type SequenceMode = "paused" | "play" | "bridge" | "hold" | "card";

/** How a cut got its picture: a seek in the same file, a new source, already there (after a hold, a card, a pause), the other element, or straight through. */
export type CutHow = "same-file" | "other-file" | "in-place" | "prepared" | "seamless";

export type Measure =
  /** A cut: ms from deciding it to the first frame from the new place, and how far past the asked-for second that frame was. */
  | { kind: "cut"; how: CutHow; itemId: string; ms: number; firstFrameOffsetMs: number | null }
  /** An out point: the last frame shown, against the clip's end (frames; under 0 = cut that many frames early). */
  | { kind: "out"; itemId: string; lastFrameVsEndFrames: number | null; by: "frame" | "clock" }
  | { kind: "hold"; itemId: string; wantedMs: number; actualMs: number }
  /** A whole play-through from a start to the end: the sequence's own length against the wall clock. */
  | { kind: "run"; wantedMs: number; actualMs: number };

export interface SequenceSnapshot {
  mode: SequenceMode;
  playing: boolean;
  index: number;
  itemId: string | null;
  spanKind: Span["kind"] | null;
  /** Waiting for the first frame of this place: the stage shows its still. */
  bridge: { file: string; at: number } | null;
  holdDrawingId: string | null;
  /** Which of the videos is showing. */
  active: number;
}

const EMPTY: Sequence = { spans: [], duration: 0, itemRange: new Map() };
const IN_PLACE = 0.002;
/** A bridge that never lands (a file that won't decode) gives up after this. */
const BRIDGE_TIMEOUT_MS = 6000;
/** No frame reported for this long while the video plays: ask for frames again, and go by the video's clock meanwhile. */
const FRAMES_SILENT_MS = 300;

/**
 * A video's speed set only when it changes. Every assignment is a rate change in AVFoundation, and a rate change
 * while the video is still seeking can deadlock WebKit's media process (2026-12-02: the editor froze when playing
 * from a spot just scrubbed to), so none is sent for nothing.
 */
function setRate(v: HTMLVideoElement, rate: number) {
  if (v.defaultPlaybackRate !== rate) v.defaultPlaybackRate = rate;
  if (v.playbackRate !== rate) v.playbackRate = rate;
}

export class SequencePlayer {
  measures: Measure[] = [];

  private seq: Sequence = EMPTY;
  private mode: SequenceMode = "paused";
  private wantPlaying = false;
  private index = 0;
  private t = 0;
  private picture: number | null = null;
  private active = 0;
  private fileOf: (string | null)[];
  private pendingSeek: (number | null)[];
  private prepared: ({ index: number; target: number } | null)[];
  private phaseAt = 0;
  private phaseOffset = 0;
  private bridge: { target: number; file: string; since: number; how: CutHow } | null = null;
  private clock = new PlayheadClock();
  private lastFrame: number | null = null;
  /** When a frame was last reported, or frames were last asked for (performance.now). */
  private framesAt = 0;
  private frameDur = 1 / 25;
  private runStart: { at: number; t: number } | null = null;
  private raf = 0;
  private vfc = 0;
  private vfcOn: HTMLVideoElement | null = null;
  private scrub: { file: string; source: number } | null = null;
  /** A frame shown outside the sequence (peek): under a trim handle. */
  private peeking: { itemId: string; t: number } | null = null;
  private scrubRaf = 0;
  private listeners = new Set<() => void>();
  private snapshot: SequenceSnapshot;
  private readonly watchesFrames: boolean;
  /** Everything plays this much slower or faster (recording a framing by hand at ½×); times stay true. */
  private rateScale = 1;
  /** The game sound's level for the clip showing (use-preview-sound.ts), and the fade around jumps (cutGain). */
  private level = 1;
  private gain = 1;
  private landedAt: number | null = null;

  constructor(
    private readonly videos: HTMLVideoElement[],
    private readonly srcOf: (file: string) => string,
  ) {
    this.fileOf = videos.map(() => null);
    this.pendingSeek = videos.map(() => null);
    this.prepared = videos.map(() => null);
    this.watchesFrames = typeof videos[0]?.requestVideoFrameCallback === "function";
    this.snapshot = this.read();
    videos.forEach((v, i) => {
      v.addEventListener("loadedmetadata", () => {
        const target = this.pendingSeek[i];
        if (target === null) return;
        this.pendingSeek[i] = null;
        v.currentTime = target;
        if (i !== this.active || !this.wantPlaying) return;
        // A frame callback asked for before the source loaded is never called (WebKit): ask again.
        this.watch();
        if (this.mode === "bridge") this.playWhenSeeked(v);
      });
    });
    this.show();
  }

  // ── reading ──

  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => {
      this.listeners.delete(notify);
    };
  };

  getSnapshot = () => this.snapshot;

  /** Plays everything at `k` times its own speed (1 = as cut). The sequence's times are unchanged. */
  setRateScale(k: number) {
    if (k === this.rateScale) return;
    const v = this.videos[this.active];
    const own = v.playbackRate / this.rateScale;
    this.rateScale = k;
    setRate(v, own * k);
  }

  /** Seconds into the whole. */
  time(): number {
    return this.t;
  }

  duration(): number {
    return this.seq.duration;
  }

  /** The source second on screen (for the crop window); null on a card. */
  pictureTime(): number | null {
    if (this.peeking) return this.peeking.t;
    const span = this.seq.spans[this.index];
    if (!span || span.kind === "card") return null;
    if (this.mode === "bridge" && this.bridge) return this.bridge.target;
    if (this.mode === "play") return this.picture;
    return sourceAt(span, this.t);
  }

  /** The video that is showing. */
  video(): HTMLVideoElement {
    return this.videos[this.active];
  }

  /** The game sound's level for the clip showing, 0–1: the player fades it out and in around jumps. */
  setLevel(level: number) {
    this.level = level;
    this.applyVolume();
  }

  private applyVolume() {
    const v = this.videos[this.active];
    const vol = Math.min(1, Math.max(0, this.level * this.gain));
    if (Math.abs(v.volume - vol) > 0.004) v.volume = vol;
  }

  // ── driving ──

  setSequence(seq: Sequence) {
    this.stop();
    this.seq = seq;
    this.prepared = this.videos.map(() => null);
    this.seek(Math.min(this.t, seq.duration));
  }

  play() {
    if (this.seq.spans.length === 0 || this.wantPlaying) return;
    this.peeking = null;
    if (this.t >= this.seq.duration - 0.01) this.t = 0;
    const at = locate(this.seq, this.t)!;
    this.wantPlaying = true;
    this.runStart = { at: performance.now(), t: this.t };
    this.enter(at.index, this.t - at.span.seqStart, false);
    if (!this.raf) this.raf = requestAnimationFrame(this.tick);
  }

  pause() {
    if (!this.wantPlaying) return;
    this.stop();
    this.emit();
  }

  toggle() {
    if (this.wantPlaying) this.pause();
    else this.play();
  }

  /** Go to a second of the whole: playing goes on from there, paused shows the frame there. */
  seek(t: number) {
    this.peeking = null;
    this.t = Math.min(Math.max(t, 0), this.seq.duration);
    const at = locate(this.seq, this.t);
    if (!at) {
      this.index = 0;
      this.emit();
      return;
    }
    this.runStart = null;
    if (this.wantPlaying) {
      this.enter(at.index, this.t - at.span.seqStart, false);
      return;
    }
    this.index = at.index;
    this.prepared = this.videos.map(() => null);
    if (at.span.kind !== "card" && at.source !== null) {
      this.scrub = { file: at.span.file, source: at.source };
      this.flushScrub();
    }
    this.emit();
  }

  /**
   * Shows source second `t` of `file` as the clip `itemId`, whether or not the sequence reaches it: the frame under
   * a trim handle being dragged past the clip's end. Pauses; a seek or play ends it. At most one seek a frame.
   */
  peek(itemId: string, file: string, t: number) {
    if (this.wantPlaying) this.stop();
    this.peeking = { itemId, t };
    this.scrub = { file, source: Math.max(0, t) };
    if (!this.scrubRaf) this.scrubRaf = requestAnimationFrame(this.flushScrub);
    if (this.snapshot.itemId !== itemId) this.emit();
  }

  /** The elements were given back (release-video.ts): nothing is loaded any more. */
  forget() {
    this.stop();
    this.fileOf = this.videos.map(() => null);
    this.pendingSeek = this.videos.map(() => null);
    this.prepared = this.videos.map(() => null);
    this.emit();
  }

  // ── inside ──

  private stop() {
    this.gain = 1;
    this.landedAt = null;
    this.applyVolume();
    this.wantPlaying = false;
    this.mode = "paused";
    this.bridge = null;
    this.runStart = null;
    for (const v of this.videos) v.pause();
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.unwatch();
  }

  /** One seek at a time while paused, always to the latest place asked for. */
  private flushScrub = () => {
    this.scrubRaf = 0;
    const s = this.scrub;
    if (!s) return;
    const v = this.videos[this.active];
    if (v.seeking && this.fileOf[this.active] === s.file) {
      this.scrubRaf = requestAnimationFrame(this.flushScrub);
      return;
    }
    this.scrub = null;
    this.load(this.active, s.file, s.source);
  };

  /** Puts `file` at `target` on a video. True when that took a new source. */
  private load(i: number, file: string, target: number): boolean {
    const v = this.videos[i];
    if (this.fileOf[i] !== file) {
      this.fileOf[i] = file;
      this.pendingSeek[i] = target;
      v.src = this.srcOf(file);
      return true;
    }
    if (v.readyState < 1) this.pendingSeek[i] = target;
    else v.currentTime = target;
    return false;
  }

  private show() {
    this.videos.forEach((v, i) => {
      v.style.visibility = i === this.active ? "visible" : "hidden";
    });
  }

  /** Asks for the showing video's next frame, afresh: a request made before a new source loaded is lost. */
  private watch() {
    if (!this.watchesFrames) return;
    const v = this.videos[this.active];
    this.unwatch();
    this.vfcOn = v;
    this.vfc = v.requestVideoFrameCallback(this.onFrame);
    this.framesAt = performance.now();
  }

  private unwatch() {
    if (this.vfc && this.vfcOn) this.vfcOn.cancelVideoFrameCallback(this.vfc);
    this.vfc = 0;
    this.vfcOn = null;
  }

  /**
   * Starts a video at `rate` once it has stopped seeking: its speed and its play() are rate changes, and sent while
   * a seek is still running they can deadlock WebKit's media process (setRate). Not at all if playing was given up
   * meanwhile, or another video is showing.
   */
  private playWhenSeeked(el: HTMLVideoElement, rate?: number) {
    const go = () => {
      if (!this.wantPlaying || this.videos[this.active] !== el) return;
      if (rate !== undefined) setRate(el, rate);
      void el.play().catch(() => {});
    };
    if (!el.seeking) {
      go();
      return;
    }
    el.addEventListener("seeked", go, { once: true });
  }

  private enter(index: number, offset: number, advancing: boolean) {
    const prev = advancing ? this.seq.spans[index - 1] : undefined;
    const span = this.seq.spans[index];
    const now = performance.now();
    this.index = index;
    this.phaseAt = now;
    this.phaseOffset = offset;
    this.t = span.seqStart + offset;

    if (span.kind === "card") {
      for (const v of this.videos) v.pause();
      this.mode = "card";
      this.bridge = null;
      this.prepareAfter(index);
      this.emit();
      return;
    }

    const v = this.videos[this.active];
    if (span.kind === "hold") {
      v.pause();
      // Back to the exact frame: playback has run a frame or two past it.
      if (this.fileOf[this.active] !== span.file || Math.abs(v.currentTime - span.srcAt) > IN_PLACE) this.load(this.active, span.file, span.srcAt);
      this.mode = "hold";
      this.bridge = null;
      this.emit();
      return;
    }

    const target = span.srcFrom + offset * span.rate;
    if (advancing && this.mode === "play" && offset === 0 && isSeamless(prev, span)) {
      // Straight on in the same file: only the rate may change.
      setRate(v, span.rate * this.rateScale);
      if (prev?.itemId !== span.itemId) this.measures.push({ kind: "cut", how: "seamless", itemId: span.itemId, ms: 0, firstFrameOffsetMs: null });
      this.emit();
      return;
    }

    // A jump: silent before the seek (a seek while sound plays crackles), back once the new place shows (landed).
    this.gain = 0;
    this.landedAt = null;
    this.applyVolume();
    let how: CutHow;
    const other = this.videos.findIndex((el, i) => {
      const p = this.prepared[i];
      return i !== this.active && !!p && p.index === index && Math.abs(p.target - target) < IN_PLACE && !el.seeking && el.readyState >= 2;
    });
    if (other >= 0) {
      v.pause();
      this.active = other;
      this.show();
      how = "prepared";
    } else if (this.fileOf[this.active] === span.file && !v.seeking && v.readyState >= 2 && Math.abs(v.currentTime - target) < IN_PLACE) {
      how = "in-place";
    } else {
      how = this.load(this.active, span.file, target) ? "other-file" : "same-file";
    }
    this.prepared[this.active] = null;
    this.applyVolume();

    const el = this.videos[this.active];
    this.mode = "bridge";
    this.bridge = { target, file: span.file, since: now, how };
    this.lastFrame = null;
    this.watch();
    // A new file isn't loaded yet (nothing to seek, no rate to race): its speed now, its play() once it's in place.
    if (this.pendingSeek[this.active] !== null) setRate(el, span.rate * this.rateScale);
    else this.playWhenSeeked(el, span.rate * this.rateScale);
    if (this.videos.length > 1) this.prepareNextCut(index);
    this.emit();
  }

  /** Under a card: the clip after it is seeked to on the showing video, which the card covers. */
  private prepareAfter(index: number) {
    const next = nextPlaySpan(this.seq, index);
    if (!next) return;
    const i = this.videos.length > 1 ? (this.active + 1) % this.videos.length : this.active;
    this.load(i, next.span.file, next.span.srcFrom);
    this.prepared[i] = { index: next.index, target: next.span.srcFrom };
  }

  /** With a second video: the next place playback has to jump to is seeked to on it. */
  private prepareNextCut(index: number) {
    const standby = (this.active + 1) % this.videos.length;
    for (let k = index + 1; k < this.seq.spans.length; k++) {
      const s = this.seq.spans[k];
      const before = this.seq.spans[k - 1];
      if (s.kind !== "play" || before.kind === "hold" || isSeamless(before, s)) continue;
      const have = this.prepared[standby];
      if (have && have.index === k && Math.abs(have.target - s.srcFrom) < IN_PLACE) return;
      this.videos[standby].pause();
      this.load(standby, s.file, s.srcFrom);
      this.prepared[standby] = { index: k, target: s.srcFrom };
      return;
    }
  }

  /** The first frame from the new place is on screen. */
  private landed(mediaTime: number, now: number) {
    const b = this.bridge;
    const span = this.seq.spans[this.index];
    if (!b || !span) return;
    this.measures.push({ kind: "cut", how: b.how, itemId: span.itemId, ms: Math.round(now - b.since), firstFrameOffsetMs: Math.round((mediaTime - b.target) * 1000) });
    this.bridge = null;
    this.mode = "play";
    this.landedAt = now;
    this.picture = mediaTime;
    this.clock.reset(mediaTime, now);
    this.clock.observe(mediaTime, now);
    this.lastFrame = mediaTime;
    this.emit();
  }

  private advance(by: "frame" | "clock") {
    const span = this.seq.spans[this.index];
    const now = performance.now();
    if (span.kind === "play") {
      this.measures.push({
        kind: "out",
        itemId: span.itemId,
        lastFrameVsEndFrames: this.lastFrame === null ? null : Math.round(((this.lastFrame - span.srcTo) / this.frameDur) * 10) / 10,
        by,
      });
    } else if (span.kind === "hold") {
      this.measures.push({ kind: "hold", itemId: span.itemId, wantedMs: Math.round((span.seqEnd - span.seqStart - this.phaseOffset) * 1000), actualMs: Math.round(now - this.phaseAt) });
    }
    if (this.index + 1 >= this.seq.spans.length) {
      if (this.runStart) this.measures.push({ kind: "run", wantedMs: Math.round((this.seq.duration - this.runStart.t) * 1000), actualMs: Math.round(now - this.runStart.at) });
      this.stop();
      this.t = this.seq.duration;
      this.emit();
      return;
    }
    this.enter(this.index + 1, 0, true);
  }

  private onFrame: VideoFrameRequestCallback = (now, meta) => {
    this.vfc = 0;
    const v = this.vfcOn;
    if (!v || !this.wantPlaying) return;
    this.framesAt = now;
    const span = this.seq.spans[this.index];
    const mt = meta.mediaTime;
    if (this.mode === "bridge" && this.bridge) {
      // A frame left over from before the jump (WebKit reports one right after it) is not the new place.
      if (mt >= this.bridge.target - 0.05 && mt <= this.bridge.target + 0.5) this.landed(mt, now);
    } else if (this.mode === "play" && span?.kind === "play") {
      if (this.lastFrame !== null) {
        const step = mt - this.lastFrame;
        if (step > 0.005 && step < 0.1) this.frameDur = Math.min(step, this.frameDur * 1.05 + 0.0001);
      }
      this.lastFrame = mt;
      this.clock.observe(mt, now);
      // The frame on screen is the last one before the end (the next would be past it): cut now.
      if (mt >= span.srcTo - 1.5 * this.frameDur) this.advance("frame");
    }
    // advance() may have asked already (a cut), on this video or the other one.
    if (this.wantPlaying && !this.vfc) this.watch();
  };

  private tick = () => {
    this.raf = 0;
    if (!this.wantPlaying) return;
    const span = this.seq.spans[this.index];
    const v = this.videos[this.active];
    const now = performance.now();
    if (!span) {
      this.stop();
      this.emit();
      return;
    }
    // WebKit sometimes never calls a frame request (one made around a load or a seek): ask again, and until frames
    // come the video's own clock stands in for them.
    const rolling = !v.paused && !v.seeking && v.readyState >= 3;
    const silent = !this.watchesFrames || (rolling && now - this.framesAt > FRAMES_SILENT_MS);
    if (silent && this.watchesFrames && (this.mode === "play" || this.mode === "bridge")) {
      const since = this.framesAt;
      this.watch();
      this.framesAt = since;
    }
    if (this.mode === "play" && span.kind === "play") {
      if (silent) {
        this.clock.observe(v.currentTime, now);
        this.lastFrame = v.currentTime;
      }
      const shown = Math.min(Math.max(this.clock.advance(now, v.playbackRate), span.srcFrom), span.srcTo);
      this.picture = shown;
      this.t = span.seqStart + (shown - span.srcFrom) / span.rate;
      // Measured to where the cut happens: a frame and a half before the end (onFrame).
      this.gain = cutGain(this.seq, this.index, (span.srcTo - 1.5 * this.frameDur - shown) / span.rate, this.landedAt === null ? null : (now - this.landedAt) / 1000);
      this.applyVolume();
      // Without frames the clock decides; with them, it only catches a stall.
      const late = silent ? span.srcTo - this.frameDur : span.srcTo + 0.25;
      if (v.currentTime >= late || v.ended) this.advance("clock");
    } else if (this.mode === "bridge" && this.bridge) {
      const waited = now - this.bridge.since;
      const there = rolling && v.currentTime >= this.bridge.target - 0.05 && v.currentTime < this.bridge.target + 2;
      if ((there && silent) || waited > BRIDGE_TIMEOUT_MS) this.landed(v.currentTime, now);
    } else if (this.mode === "hold" || this.mode === "card") {
      this.t = Math.min(span.seqEnd, span.seqStart + this.phaseOffset + (now - this.phaseAt) / 1000);
      if (this.t >= span.seqEnd) this.advance("clock");
    }
    if (this.wantPlaying && !this.raf) this.raf = requestAnimationFrame(this.tick);
  };

  private read(): SequenceSnapshot {
    const span = this.seq.spans[this.index];
    return {
      mode: this.mode,
      playing: this.wantPlaying,
      index: this.index,
      itemId: this.peeking?.itemId ?? span?.itemId ?? null,
      spanKind: this.peeking ? "play" : (span?.kind ?? null),
      bridge: this.bridge ? { file: this.bridge.file, at: this.bridge.target } : null,
      holdDrawingId: this.mode === "hold" && span?.kind === "hold" ? span.drawingId : null,
      active: this.active,
    };
  }

  private emit() {
    this.snapshot = this.read();
    for (const notify of this.listeners) notify();
  }
}
