import { BasicMIDI } from "spessasynth_core";
import { extractLyrics, karaokeHeaders } from "./lyrics.js";

/**
 * KAR time → video time through the singer's sync points: one point shifts everything; two or more
 * stretch the lyrics between points (a music video or live take rarely keeps the KAR's tempo).
 */
export function mapLyricTime(anchors, t) {
  if (!anchors.length) return t;
  if (anchors.length === 1) return t + anchors[0].at - anchors[0].base;
  let i = anchors.findIndex((a) => a.base > t);
  i = i === -1 ? anchors.length - 1 : Math.max(i, 1);
  const a = anchors[i - 1], b = anchors[i];
  return a.at + (t - a.base) * (b.at - a.at) / (b.base - a.base);
}

/** Adds a sync point, replacing one on the same line and dropping any it would put out of order. */
export function addSyncPoint(anchors, point) {
  return [...anchors.filter((a) => a.base !== point.base && (a.base < point.base ? a.at < point.at : a.at > point.at)), point].sort((a, b) => a.base - b.base);
}

// Audio comes from this hidden local player. The separate display stays muted.
export class VideoPlayer {
  constructor() {
    this.media = document.createElement("video");
    this.media.hidden = true;
    this.media.preload = "auto";
    document.body.append(this.media);
    this.song = null;
    this.baseLines = [];
    this.lines = [];
    this.anchors = [];
    this.headers = {};
    this.key = 0;
    this.tempo = 1;
    this.guide = false;
    this.melodyChannel = -1;
    this.onEnded = () => {};
    this.onError = () => {};
    this.media.addEventListener("ended", () => { if (this.song) this.onEnded(); });
    this.media.addEventListener("error", () => { if (this.song) this.onError(new Error("The saved karaoke video could not be played.")); });
  }
  /** `kar`: the song's .kar/.mid bytes when a no-vocals music video stands in for the MIDI band; its lyrics show, timed by the song's sync points. */
  async play(song, url, kar = null, anchors = []) {
    this.song = song;
    this.baseLines = [];
    this.headers = {};
    if (kar) {
      const midi = BasicMIDI.fromArrayBuffer(kar.slice(0), song.path);
      this.baseLines = extractLyrics(midi);
      this.headers = karaokeHeaders(midi);
    }
    this.setLyricSync(anchors);
    this.media.src = url;
    this.media.playbackRate = this.tempo;
    await this.media.play();
  }
  // A KAR file's timing doesn't match a music video's intro, so the singer lines the lyrics up once per song.
  /** `anchors`: [{ base, at }] — the KAR line starting at `base` seconds is sung at `at` in the video. */
  setLyricSync(anchors) {
    this.anchors = [...anchors].sort((a, b) => a.base - b.base);
    const map = (t) => mapLyricTime(this.anchors, t);
    this.lines = this.baseLines.map((l) => ({ ...l, start: map(l.start), end: map(l.end), syllables: l.syllables.map((s) => ({ ...s, time: map(s.time) })) }));
  }
  stop() { this.song = null; this.baseLines = []; this.lines = [];this.media.pause(); this.media.removeAttribute("src"); this.media.load(); }
  togglePause() { if (!this.song) return; if (this.media.paused) this.media.play().catch(this.onError); else this.media.pause(); }
  get paused() { return this.media.paused; }
  get time() { return this.media.currentTime; }
  get duration() { return Number.isFinite(this.media.duration) ? this.media.duration : 0; }
  seek(seconds) { if (this.song) this.media.currentTime = Math.max(0, Math.min(seconds, this.duration || seconds)); }
  setTempo(value) { this.tempo = Math.max(0.5, Math.min(1.5, Math.round(value * 20) / 20)); this.media.playbackRate = this.tempo; }
  setVolume(value) { this.media.volume = Math.max(0, Math.min(1, value)); }
  setKey() {}
  setGuide() {}
  setMix() {}
  setEcho() {}
}
