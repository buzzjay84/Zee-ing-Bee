const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn, execFileSync } = require("node:child_process");
const { SELECTION_POLICY } = require("./online-videos");

const TOOL_RELEASE = "2026.10.21";
// Saved videos older than this target are re-downloaded once at full quality.
const VIDEO_QUALITY = 1080;
const activeDownloads = new Set();
function cancelVideoDownloads() {
  for (const child of activeDownloads) child.kill();
}
const songKey = (song) => /^[a-f0-9]{64}$/.test(song.cacheKey ?? "") ? song.cacheKey : crypto.createHash("sha256").update(`${song.title.trim().toLowerCase()}|${song.artist.trim().toLowerCase()}`).digest("hex");

async function ensureDownloader(toolsDir) {
  const name = process.platform === "win32" ? "yt-dlp.exe" : process.platform === "darwin" ? "yt-dlp_macos" : "yt-dlp_linux";
  const target = path.join(toolsDir, `${TOOL_RELEASE}-${name}`);
  const base = `https://github.com/yt-dlp/yt-dlp/releases/download/${TOOL_RELEASE}`;
  fs.mkdirSync(toolsDir, { recursive: true });
  const sumsResponse = await fetch(`${base}/SHA2-256SUMS`, { signal: AbortSignal.timeout(30000) });
  if (!sumsResponse.ok) throw new Error("Unable to verify the video downloader");
  const line = (await sumsResponse.text()).split(/\r?\n/).find((entry) => entry.trim().endsWith(` ${name}`));
  const expected = line?.split(/\s+/)[0];
  if (!/^[a-f0-9]{64}$/.test(expected ?? "")) throw new Error("Missing downloader checksum");
  if (fs.existsSync(target) && crypto.createHash("sha256").update(fs.readFileSync(target)).digest("hex") === expected) return target;
  const response = await fetch(`${base}/${name}`, { signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw new Error("Unable to install the video downloader");
  const bytes = Buffer.from(await response.arrayBuffer());
  if (crypto.createHash("sha256").update(bytes).digest("hex") !== expected) throw new Error("Video downloader verification failed");
  fs.writeFileSync(`${target}.tmp`, bytes, { mode: 0o755 });
  fs.renameSync(`${target}.tmp`, target);
  return target;
}

// YouTube only serves single-file MP4s at 360p, so HD needs ffmpeg to merge the streams.
function bundledFfmpeg() {
  try {
    const file = require("ffmpeg-static")?.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
    return file && fs.existsSync(file) ? file : null;
  } catch { return null; }
}

function formatArgs(withAudio, ffmpeg) {
  if (!ffmpeg) return ["-f", withAudio ? "best[ext=mp4][acodec!=none][vcodec!=none]" : "bestvideo[ext=mp4][vcodec^=avc1]/best[ext=mp4]"];
  return [
    "--ffmpeg-location", ffmpeg, "--merge-output-format", "mp4",
    "-S", `res:${VIDEO_QUALITY},vcodec:h264,acodec:aac`,
    "-f", withAudio ? "bv*+ba/b" : "bv*/b",
  ];
}

// Not every source video is actually available at the target resolution (e.g. an old or
// low-effort upload may top out at 480p); probe what we really got instead of assuming.
function probeHeight(file, ffmpeg) {
  if (!ffmpeg) return null;
  try {
    execFileSync(ffmpeg, ["-hide_banner", "-i", file], { stdio: ["ignore", "ignore", "pipe"], timeout: 15000 });
  } catch (error) {
    const heights = [...String(error.stderr ?? "").matchAll(/Video:.*?\b[1-9]\d{1,4}x(\d{2,5})\b/g)].map((m) => Number(m[1]));
    if (heights.length) return Math.max(...heights);
  }
  return null;
}

/** The best video size YouTube offers for a video, as { height, aspect }, without downloading it; null if unknown. */
async function probeOnlineHeight(tool, id) {
  if (!/^[\w-]{11}$/.test(id)) return null;
  const output = await new Promise((resolve) => {
    const child = spawn(tool, ["--no-warnings", "--skip-download", "-f", "bv*", "--print", "%(width)s %(height)s", `https://www.youtube.com/watch?v=${id}`], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    let text = "";
    const timer = setTimeout(() => child.kill(), 30000);
    child.stdout.on("data", (chunk) => { text += chunk; });
    child.on("error", () => { clearTimeout(timer); resolve(""); });
    child.on("close", () => { clearTimeout(timer); resolve(text); });
  });
  const [width, height] = output.trim().split(" ").map(Number);
  return height > 0 ? { height, aspect: width > 0 ? width / height : null } : null;
}

// HD files can be hundreds of MB; on a slow link the download is still fine as long as
// it keeps making progress. So this times out on inactivity, not on total elapsed time,
// with a generous absolute cap only as a backstop against a wedged process.
const STALL_TIMEOUT = 90000;
const MAX_DOWNLOAD_TIME = 3600000;
function downloadVideo(tool, id, output, { nodePath = process.execPath, withAudio = false, ffmpeg = bundledFfmpeg() } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(tool, [
      "--ignore-config", "--no-playlist", "--newline", "--no-warnings",
      "--js-runtimes", `node:${nodePath}`, "--retries", "2", "--socket-timeout", "20",
      "--max-filesize", "600M", "--no-mtime",
      ...formatArgs(withAudio, ffmpeg),
      "-o", output, `https://www.youtube.com/watch?v=${id}`,
    ], { windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdio: ["ignore", "pipe", "pipe"] });
    activeDownloads.add(child);
    child.once("close", () => activeDownloads.delete(child));
    let errorText = "";
    child.stderr.on("data", (chunk) => { errorText = (errorText + chunk.toString()).slice(-3000); });
    let stallTimer;
    const onStall = () => { child.kill(); reject(new Error("Video download stalled")); };
    const resetStall = () => { clearTimeout(stallTimer); stallTimer = setTimeout(onStall, STALL_TIMEOUT); };
    resetStall();
    child.stdout.on("data", resetStall);
    const hardCap = setTimeout(onStall, MAX_DOWNLOAD_TIME);
    const finish = () => { clearTimeout(stallTimer); clearTimeout(hardCap); };
    child.on("error", (error) => { finish(); reject(error); });
    child.on("close", (code) => { finish(); code === 0 ? resolve() : reject(new Error(errorText.trim() || `Video download failed (${code})`)); });
  });
}

function validVideo(file) {
  try {
    if (fs.statSync(file).size < 1024) return false;
    const fd = fs.openSync(file, "r");
    try {
      const total = fs.fstatSync(fd).size;
      const header = Buffer.alloc(16);
      const types = new Set();
      let offset = 0;
      let count = 0;
      while (offset < total && count++ < 10000) {
        if (total - offset < 8) return false;
        fs.readSync(fd, header, 0, Math.min(16, total - offset), offset);
        const type = header.toString("ascii", 4, 8);
        let size = header.readUInt32BE(0);
        let headerSize = 8;
        if (size === 1) {
          if (total - offset < 16) return false;
          const large = header.readBigUInt64BE(8);
          if (large > BigInt(Number.MAX_SAFE_INTEGER)) return false;
          size = Number(large);
          headerSize = 16;
        } else if (size === 0) size = total - offset;
        if (size < headerSize || offset + size > total) return false;
        types.add(type);
        offset += size;
      }
      return offset === total && types.has("ftyp") && types.has("moov") && types.has("mdat");
    } finally { fs.closeSync(fd); }
  } catch { return false; }
}

function hasAudioTrack(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const total = fs.fstatSync(fd).size;
    const header = Buffer.alloc(16);
    let offset = 0;
    while (offset + 8 <= total) {
      fs.readSync(fd, header, 0, Math.min(16, total - offset), offset);
      const type = header.toString("ascii", 4, 8);
      let size = header.readUInt32BE(0);
      if (size === 1) size = Number(header.readBigUInt64BE(8));
      else if (size === 0) size = total - offset;
      if (!Number.isSafeInteger(size) || size < 8 || offset + size > total) return false;
      if (type === "moov" && size <= 16 * 1024 * 1024) {
        const data = Buffer.alloc(size);
        fs.readSync(fd, data, 0, size, offset);
        let index = -1;
        while ((index = data.indexOf("hdlr", index + 1, "ascii")) !== -1) {
          if (data.toString("ascii", index + 12, index + 16) === "soun") return true;
        }
      }
      offset += size;
    }
  } catch {} finally { if (fd !== undefined) fs.closeSync(fd); }
  return false;
}

function createVideoCache(root, options = {}) {
  const policy = options.policy ?? SELECTION_POLICY;
  const manifestFile = path.join(root, "index.json");
  let manifest = {};
  try { manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8")); } catch {}
  // A download that finished while its old copy was playing waits beside it; nothing has the file open at startup.
  const savedIds = new Set(Object.values(manifest).map((entry) => entry.id));
  try {
    for (const name of fs.readdirSync(root)) {
      const id = name.match(/^([\w-]{11})\.(?:audio\.)?download\.mp4$/)?.[1];
      const file = path.join(root, name);
      if (id && savedIds.has(id) && validVideo(file) && (!options.withAudio || hasAudioTrack(file))) {
        // Fresh mtime, so the no-vocals copy made from the old file counts as stale and is remade.
        try { fs.renameSync(file, path.join(root, `${id}.mp4`)); fs.utimesSync(path.join(root, `${id}.mp4`), new Date(), new Date()); } catch {}
      }
    }
  } catch {}
  let downloader;
  let tail = Promise.resolve();
  const pending = new Map();
  async function mirror(saved, song) {
    if (saved && options.onSaved) {
      try { await options.onSaved(saved, song); } catch (error) { console.warn("Could not export downloaded asset:", error.message); }
    }
    return saved;
  }
  const get = (song) => {
    const entry = manifest[songKey(song)];
    if (!entry || !/^[\w-]{11}$/.test(entry.id)) return null;
    const file = path.join(root, `${entry.id}.mp4`);
    return validVideo(file) ? { ...entry, path: file, hasAudio: hasAudioTrack(file) } : null;
  };
  const fullQuality = (id) => Object.values(manifest).some((entry) => entry.id === id && atTargetQuality(entry));
  function save(song, candidate, onStatus = () => {}) {
    const existing = get(song);
    if (existing?.id === candidate.id && (!options.withAudio || existing.hasAudio) && atTargetQuality(existing)) return mirror(existing, song);
    if (!/^[\w-]{11}$/.test(candidate.id)) return Promise.reject(new Error("Invalid video ID"));
    const key = songKey(song);
    const requestKey = `${key}|${candidate.id}`;
    if (pending.has(requestKey)) return pending.get(requestKey);
    onStatus("queued");
    const task = tail.catch(() => {}).then(async () => {
      let swapLater = null;
      fs.mkdirSync(root, { recursive: true });
      const finalFile = path.join(root, `${candidate.id}.mp4`);
      if (!validVideo(finalFile) || options.withAudio && !hasAudioTrack(finalFile) || !fullQuality(candidate.id)) {
        onStatus("downloading");
        downloader ??= (options.ensureDownloader ?? ensureDownloader)(path.join(root, "tools")).catch((error) => { downloader = null; throw error; });
        const tool = await downloader;
        const tempFile = path.join(root, `${candidate.id}.${options.withAudio ? "audio." : ""}download.mp4`);
        // A prior interrupted attempt can leave yt-dlp's per-stream fragments (e.g. ".f137.mp4", ".part")
        // behind; stale ones can make the next merge silently produce an incomplete file.
        const fragmentPrefix = path.basename(tempFile, ".mp4");
        for (const name of fs.readdirSync(root)) {
          if (name.startsWith(fragmentPrefix) && name !== path.basename(tempFile)) {
            try { fs.unlinkSync(path.join(root, name)); } catch {}
          }
        }
        if (fs.existsSync(tempFile) && !validVideo(tempFile)) fs.unlinkSync(tempFile);
        await (options.downloadVideo ?? downloadVideo)(tool, candidate.id, tempFile, { withAudio: Boolean(options.withAudio) });
        if (!validVideo(tempFile)) throw new Error("The downloaded video is incomplete");
        if (options.withAudio && !hasAudioTrack(tempFile)) throw new Error("The video has no audio track. Try another version.");
        try { fs.renameSync(tempFile, finalFile); } catch (error) {
          // Windows won't replace a video that is playing or being read; the finished download is swapped in at the next start.
          if (!["EPERM", "EBUSY", "EACCES"].includes(error.code)) throw error;
          swapLater = tempFile;
        }
      }
      const height = (options.probeHeight ?? probeHeight)(swapLater ?? finalFile, bundledFfmpeg());
      manifest[key] = {
        id: candidate.id, title: candidate.title, songTitle: song.title, artist: song.artist, policy,
        quality: height ?? VIDEO_QUALITY, qualityCapped: height != null && height < VIDEO_QUALITY,
        savedAt: new Date().toISOString(),
      };
      fs.writeFileSync(`${manifestFile}.tmp`, JSON.stringify(manifest, null, 2));
      fs.renameSync(`${manifestFile}.tmp`, manifestFile);
      onStatus("saved");
      return mirror(get(song), song);
    }).finally(() => pending.delete(requestKey));
    pending.set(requestKey, task);
    tail = task.catch(() => {});
    return task;
  }
  // Resolves with the download already running for this song, if any.
  const pendingFor = (song) => {
    const prefix = `${songKey(song)}|`;
    for (const [requestKey, task] of pending) if (requestKey.startsWith(prefix)) return task;
    return null;
  };
  const list = () => Object.entries(manifest).flatMap(([key, entry]) => {
    if (!/^[\w-]{11}$/.test(entry.id)) return [];
    const file = path.join(root, `${entry.id}.mp4`);
    return validVideo(file) ? [{ ...entry, key, path: file, hasAudio: hasAudioTrack(file) }] : [];
  });
  return { get, save, list, pendingFor, root };
}

// Shared with main.js: whether a saved entry is done upgrading (hit the target, or capped below it).
const atTargetQuality = (entry) => entry?.quality === VIDEO_QUALITY || Boolean(entry?.qualityCapped);

// The number marks the filter version (3: steep bass, same-polarity channels); older copies are remade at startup.
const noVocalsFile = (file) => file.replace(/\.mp4$/i, ".novocals3.mp4");
// Lead vocals sit in the centre of a stereo mix: left minus right cancels them, and the
// low end is added back from the original so the bass and kick survive the cancel.
// shortcut: centre-cancel leaves reverb and backing vocals faintly audible; an AI stem separator would be cleaner.
const NO_VOCALS_FILTER = "[0:a]asplit[a][b];[a]pan=stereo|c0=c0-c1|c1=c0-c1[side];[b]lowpass=f=120,lowpass=f=120,lowpass=f=120,lowpass=f=120[low];[side][low]amix=inputs=2:normalize=0[out]";

/** The no-vocals copy's path if it exists and is newer than its source (a re-download in HD makes it stale), else null. */
function noVocalsReady(file) {
  const target = noVocalsFile(file);
  try { return validVideo(target) && hasAudioTrack(target) && fs.statSync(target).mtimeMs >= fs.statSync(file).mtimeMs ? target : null; } catch { return null; }
}

/** Saves `<id>.novocals.mp4` beside a saved music video: same picture, vocals removed. Resolves with its path. */
function makeNoVocals(file, ffmpeg = bundledFfmpeg()) {
  const target = noVocalsFile(file);
  if (noVocalsReady(file)) return Promise.resolve(target);
  for (const old of [".novocals.mp4", ".novocals2.mp4"]) fs.rmSync(file.replace(/\.mp4$/i, old), { force: true }); // older-filter copies this one replaces
  if (!ffmpeg) return Promise.reject(new Error("ffmpeg is unavailable"));
  const temp = target.replace(/\.mp4$/i, ".part.mp4");
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-i", file, "-filter_complex", NO_VOCALS_FILTER, "-map", "0:v:0", "-map", "[out]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", temp], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let errorText = "";
    child.stderr.on("data", (chunk) => { errorText = (errorText + chunk).slice(-2000); });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0 && validVideo(temp) && hasAudioTrack(temp)) { fs.renameSync(temp, target); resolve(target); return; }
      try { fs.unlinkSync(temp); } catch {}
      reject(new Error(errorText.trim() || `Vocal removal failed (${code})`));
    });
  });
}

module.exports = { VIDEO_QUALITY, atTargetQuality, createVideoCache, ensureDownloader, probeOnlineHeight, validVideo, hasAudioTrack, cancelVideoDownloads, makeNoVocals, noVocalsFile, noVocalsReady };
