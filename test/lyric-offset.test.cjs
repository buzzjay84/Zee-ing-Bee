const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = () => import(pathToFileURL(path.join(__dirname, "../src/renderer/video-player.js")));

test("one sync point shifts the lyrics; two or more stretch them between points", async () => {
  const { mapLyricTime } = await load();
  assert.equal(mapLyricTime([], 10), 10);
  assert.equal(mapLyricTime([{ base: 10, at: 30 }], 50), 70);
  // The video runs 10% slower than the KAR between the points, and the stretch carries on past them.
  const two = [{ base: 10, at: 30 }, { base: 110, at: 140 }];
  assert.equal(mapLyricTime(two, 10), 30);
  assert.equal(mapLyricTime(two, 60), 85);
  assert.equal(mapLyricTime(two, 110), 140);
  assert.equal(mapLyricTime(two, 210), 250);
  assert.equal(mapLyricTime(two, 0), 19);
});

test("a new sync point replaces one on the same line and drops any it would put out of order", async () => {
  const { addSyncPoint } = await load();
  const points = [{ base: 10, at: 30 }, { base: 50, at: 70 }, { base: 90, at: 110 }];
  assert.deepEqual(addSyncPoint(points, { base: 50, at: 72 }), [{ base: 10, at: 30 }, { base: 50, at: 72 }, { base: 90, at: 110 }]);
  assert.deepEqual(addSyncPoint(points, { base: 70, at: 115 }), [{ base: 10, at: 30 }, { base: 50, at: 70 }, { base: 70, at: 115 }]);
});

test("the player times every line and syllable through the sync points", async () => {
  const { VideoPlayer } = await load();
  const p = { baseLines: [{ start: 10, end: 12, syllables: [{ text: "Kon", time: 10 }, { text: "sen", time: 11 }] }] };
  VideoPlayer.prototype.setLyricSync.call(p, [{ base: 10, at: 30 }]);
  assert.deepEqual([p.lines[0].start, p.lines[0].end, p.lines[0].syllables.map((s) => s.time)], [30, 32, [30, 31]]);
  assert.equal(p.baseLines[0].start, 10);
});
