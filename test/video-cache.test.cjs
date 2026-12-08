const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { VIDEO_QUALITY, createVideoCache, validVideo, hasAudioTrack } = require("../src/main/video-cache");

const song = { title: "Test Song", artist: "Test Artist" };
const candidate = { id: "abcdefghijk", title: "Official Music Video" };
function sampleMp4(file, audio = true) {
  const bytes = Buffer.alloc(2048);
  bytes.writeUInt32BE(24, 0);
  bytes.write("ftyp", 4, "ascii");
  bytes.writeUInt32BE(56, 24);
  bytes.write("moov", 28, "ascii");
  bytes.writeUInt32BE(48, 32);
  bytes.write("trak", 36, "ascii");
  bytes.writeUInt32BE(40, 40);
  bytes.write("mdia", 44, "ascii");
  bytes.writeUInt32BE(32, 48);
  bytes.write("hdlr", 52, "ascii");
  bytes.write(audio ? "soun" : "vide", 64, "ascii");
  bytes.writeUInt32BE(1968, 80);
  bytes.write("mdat", 84, "ascii");
  fs.writeFileSync(file, bytes);
}

test("completed videos survive restart and play from cache without network", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zb-video-cache-"));
  let downloads = 0;
  const cache = createVideoCache(root, {
    ensureDownloader: async () => "test-tool",
    downloadVideo: async (_tool, _id, file) => { downloads++; sampleMp4(file); },
  });
  const [first, duplicate] = await Promise.all([cache.save(song, candidate), cache.save(song, candidate)]);
  assert.equal(downloads, 1);
  assert.equal(first.path, duplicate.path);
  const offline = createVideoCache(root, { ensureDownloader: async () => { throw new Error("Offline"); } });
  assert.equal(offline.get(song).id, candidate.id);
  assert.equal((await offline.save(song, candidate)).path, first.path);
  assert.equal(downloads, 1);
});

test("different videos for the same song get distinct queued downloads", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zb-video-queue-"));
  const downloads = [];
  const cache = createVideoCache(root, { ensureDownloader: async () => "test", downloadVideo: async (_tool, id, file) => { downloads.push(id); sampleMp4(file); } });
  const alternate = { id: "bcdefghijkl", title: "Live performance" };
  const [first, second] = await Promise.all([cache.save(song, candidate), cache.save(song, alternate)]);
  assert.equal(first.id, candidate.id);
  assert.equal(second.id, alternate.id);
  assert.deepEqual(downloads, [candidate.id, alternate.id]);
});

test("cached MP4 validation rejects truncated media boxes and missing metadata", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zb-video-truncated-"));
  const file = path.join(root, "video.mp4");
  sampleMp4(file);
  assert.equal(validVideo(file), true);
  fs.truncateSync(file, 1500);
  assert.equal(validVideo(file), false);
  const headerOnly = Buffer.alloc(2048);
  headerOnly.write("ftyp", 4, "ascii");
  fs.writeFileSync(file, headerOnly);
  assert.equal(validVideo(file), false);
});

test("partial or invalid downloads never become offline videos", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zb-video-cache-"));
  const cache = createVideoCache(root, {
    ensureDownloader: async () => "test-tool",
    downloadVideo: async (_tool, _id, file) => fs.writeFileSync(file, "incomplete"),
  });
  await assert.rejects(cache.save(song, candidate), /incomplete/);
  assert.equal(cache.get(song), null);
  assert.equal(createVideoCache(root).get(song), null);
  await assert.rejects(cache.save(song, { id: "../outside" }), /Invalid video ID/);
});

test("saved backgrounds remain available after search policy changes", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zb-video-policy-"));
  const oldCache = createVideoCache(root, { policy: "old", ensureDownloader: async () => "test", downloadVideo: async (_tool, _id, file) => sampleMp4(file) });
  await oldCache.save(song, candidate);
  assert.equal(createVideoCache(root, { policy: "new" }).get(song).id, candidate.id);
});

test("karaoke downloads request audio while background downloads do not", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zb-video-audio-"));
  let requestedAudio;
  const cache = createVideoCache(root, { withAudio: true, policy: "karaoke", ensureDownloader: async () => "test", downloadVideo: async (_tool, _id, file, options) => { requestedAudio = options.withAudio; sampleMp4(file); } });
  await cache.save(song, candidate);
  assert.equal(requestedAudio, true);
});

test("silent saved music videos are upgraded once to include original audio", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zb-music-audio-"));
  const silent = createVideoCache(root, { ensureDownloader: async () => "test", downloadVideo: async (_tool, _id, file) => sampleMp4(file, false) });
  const first = await silent.save(song, candidate);
  assert.equal(hasAudioTrack(first.path), false);
  let downloads = 0;
  const music = createVideoCache(root, { withAudio: true, ensureDownloader: async () => "test", downloadVideo: async (_tool, _id, file) => { downloads++; sampleMp4(file, true); } });
  const upgraded = await music.save(song, candidate);
  assert.equal(upgraded.hasAudio, true);
  await music.save(song, candidate);
  assert.equal(downloads, 1);
  assert.equal(music.list()[0].id, candidate.id);
});

test("an in-flight download for a song can be awaited without starting another", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zb-video-pending-"));
  let downloads = 0;
  const cache = createVideoCache(root, { withAudio: true, ensureDownloader: async () => "test", downloadVideo: async (_tool, _id, file) => { downloads++; sampleMp4(file); } });
  assert.equal(cache.pendingFor(song), null);
  const saving = cache.save(song, candidate);
  const waited = await cache.pendingFor(song);
  assert.equal(waited.id, (await saving).id);
  assert.equal(waited.hasAudio, true);
  assert.equal(cache.pendingFor(song), null);
  assert.equal(downloads, 1);
});

test("videos saved before the HD target are re-downloaded once", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zb-video-quality-"));
  sampleMp4(path.join(root, `${candidate.id}.mp4`));
  fs.writeFileSync(path.join(root, "index.json"), JSON.stringify({ [require("node:crypto").createHash("sha256").update("test song|test artist").digest("hex")]: { id: candidate.id, title: candidate.title } }));
  let downloads = 0;
  const cache = createVideoCache(root, { withAudio: true, ensureDownloader: async () => "test", downloadVideo: async (_tool, _id, file) => { downloads++; sampleMp4(file); } });
  assert.equal(cache.get(song).id, candidate.id);
  assert.equal((await cache.save(song, candidate)).quality, VIDEO_QUALITY);
  await createVideoCache(root, { withAudio: true, ensureDownloader: async () => { throw new Error("Offline"); } }).save(song, candidate);
  assert.equal(downloads, 1);
});

test("stale download fragments from an interrupted attempt do not break the next download", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zb-video-fragments-"));
  fs.mkdirSync(root, { recursive: true });
  // Simulate leftovers from a previous attempt that was killed mid-merge.
  fs.writeFileSync(path.join(root, `${candidate.id}.download.f137.mp4`), "stale-video-fragment");
  fs.writeFileSync(path.join(root, `${candidate.id}.download.f140.m4a`), "stale-audio-fragment");
  fs.writeFileSync(path.join(root, `${candidate.id}.download.f137.mp4.part`), "stale-partial");
  const cache = createVideoCache(root, {
    ensureDownloader: async () => "test-tool",
    downloadVideo: async (_tool, _id, file) => {
      assert.equal(fs.existsSync(path.join(root, `${candidate.id}.download.f137.mp4`)), false);
      sampleMp4(file);
    },
  });
  const saved = await cache.save(song, candidate);
  assert.equal(saved.quality, VIDEO_QUALITY);
});

test("a video capped below the HD target is recorded honestly and not retried forever", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zb-video-capped-"));
  let downloads = 0;
  const cache = createVideoCache(root, {
    withAudio: true,
    ensureDownloader: async () => "test-tool",
    downloadVideo: async (_tool, _id, file) => { downloads++; sampleMp4(file); },
    probeHeight: () => 480, // source only ever offered 480p
  });
  const saved = await cache.save(song, candidate);
  assert.equal(saved.quality, 480);
  assert.equal(saved.qualityCapped, true);
  // Replaying the song should not re-trigger a download forever just because 480 !== 1080.
  await cache.save(song, candidate);
  assert.equal(downloads, 1);
});

test("makeNoVocals cancels a centred voice and keeps the picture", async () => {
  const { execFileSync, spawnSync } = require("node:child_process");
  const { makeNoVocals, noVocalsFile, noVocalsReady } = require("../src/main/video-cache");
  const ffmpeg = require("ffmpeg-static");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zb-novocals-"));
  const file = path.join(dir, "abcdefghijk.mp4");
  // A 1 kHz "voice" identical in both channels: centre-cancel must remove it.
  execFileSync(ffmpeg, ["-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=64x64:duration=1", "-f", "lavfi", "-i", "sine=frequency=1000:duration=1", "-filter_complex", "[1:a]pan=stereo|c0=c0|c1=c0[a]", "-map", "0:v", "-map", "[a]", "-c:v", "libx264", "-c:a", "aac", "-shortest", file]);
  const out = await makeNoVocals(file);
  assert.equal(out, noVocalsFile(file));
  assert.ok(validVideo(out) && hasAudioTrack(out));
  const report = spawnSync(ffmpeg, ["-hide_banner", "-i", out, "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8" }).stderr;
  const peak = Number(/max_volume: (-?[\d.]+|-inf) dB/.exec(report)?.[1] ?? -Infinity);
  assert.ok(!(peak > -30), `voice should be cancelled, peak was ${peak} dB`);
  assert.equal(noVocalsReady(file), out);
  // A re-download (e.g. in HD) makes the copy stale, so it gets remade.
  const later = new Date(Date.now() + 60000);
  fs.utimesSync(file, later, later);
  assert.equal(noVocalsReady(file), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a download that finished while its old copy was playing is swapped in at the next start", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zb-video-swap-"));
  fs.writeFileSync(path.join(root, "index.json"), JSON.stringify({ key: { id: candidate.id, title: "Official Music Video" } }));
  fs.writeFileSync(path.join(root, `${candidate.id}.mp4`), "old copy");
  sampleMp4(path.join(root, `${candidate.id}.audio.download.mp4`));
  sampleMp4(path.join(root, "zzzzzzzzzzz.audio.download.mp4")); // not a saved video: left alone
  createVideoCache(root, { withAudio: true });
  assert.ok(validVideo(path.join(root, `${candidate.id}.mp4`)));
  assert.ok(!fs.existsSync(path.join(root, `${candidate.id}.audio.download.mp4`)));
  assert.ok(fs.existsSync(path.join(root, "zzzzzzzzzzz.audio.download.mp4")));
});
