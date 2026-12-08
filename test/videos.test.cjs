const { test } = require("node:test");
const assert = require("node:assert/strict");
const { rankVideos, preferHD, parseSearch, createOnlineSearch, looksConcert } = require("../src/main/online-videos");

test("music video selection excludes other artists and karaoke covers", () => {
  const song = { title: "Hawak Kamay", artist: "Yeng Constantino" };
  const items = [
    { id: "abcdefghijk", title: "Hawak Kamay (Karaoke)", channel: "Yeng Constantino" },
    { id: "bcdefghijkl", title: "Hawak Kamay Official Music Video", channel: "Other Artist" },
    { id: "cdefghijklm", title: "Yeng Constantino - Hawak Kamay (Official Lyric Video)", channel: "Sony Music" },
    { id: "defghijklmn", title: "Yeng Constantino - Hawak Kamay (Official Music Video)", channel: "Sony Music" },
  ];
  assert.deepEqual(rankVideos(items, song).map((v) => v.id), ["defghijklmn"]);
  assert.deepEqual(rankVideos([{ id: "MXlZ49vQQII", title: "MUSIC VIDEO - Yeng Constantino - Hawak Kamay", channel: "JosephineConstantino" }], song), []);
});

test("official music videos take priority over newer live performances", () => {
  const song = { title: "Song", artist: "Artist" };
  const items = [
    { id: "abcdefghijk", title: "Artist Song Live Session", channel: "Artist", published: "1d ago", duration: 200 },
    { id: "bcdefghijkl", title: "Artist Song Official Music Video", channel: "Artist", published: "3y ago", duration: 200 },
    { id: "cdefghijklm", title: "Artist Song Official Music Video", channel: "Artist", published: "1y ago", duration: 200 },
  ];
  assert.deepEqual(rankVideos(items, song).map((v) => v.id), ["cdefghijklm", "bcdefghijkl", "abcdefghijk"]);
});

test("live candidates remain available after all music video candidates fail", () => {
  const song = { title: "Song", artist: "Artist" };
  const musicVideos = Array.from({ length: 6 }, (_, index) => ({ id: `abcdefghij${index}`, title: "Artist Song Official Music Video", channel: "Artist", published: `${index + 1}y ago`, duration: 200 }));
  const live = { id: "artistlive1", title: "Artist Song Live Session", channel: "Artist", published: "1d ago", duration: 200 };
  const result = rankVideos([...musicVideos, live], song);
  assert.deepEqual(result.map((item) => item.kind), ["music-video", "music-video", "music-video", "live"]);
  assert.equal(result.at(-1).id, live.id);
});

test("search parsing accepts video results and ignores channel results", () => {
  const data = { contents: [{ videoRenderer: { videoId: "abcdefghijk", title: { runs: [{ text: "Song" }] }, ownerText: { runs: [{ text: "Artist" }] } } }, { channelRenderer: { channelId: "other" } }] };
  assert.deepEqual(parseSearch(`<script>var ytInitialData = ${JSON.stringify(data)};</script>`), [{ id: "abcdefghijk", title: "Song", channel: "Artist", verified: false, published: "", duration: null }]);
  assert.deepEqual(parseSearch("Consent required"), []);
});

test("recent official live performances outrank older ones and exclude reposts", () => {
  const song = { title: "Chinito", artist: "Yeng Constantino" };
  const items = [
    { id: "abcdefghijk", title: "Yeng Constantino Chinito Live", channel: "Yeng Constantino", published: "3 years ago", duration: 240 },
    { id: "lgmRUQm-Guw", title: "Yeng Live: NEW GEN | Chinito | Yeng Constantino and KAIA", channel: "Yeng Constantino", published: "2mo ago", duration: 240 },
    { id: "bcdefghijkl", title: "Yeng Constantino Chinito Live", channel: "Random Reuploads", verified: true, published: "1 day ago", duration: 240 },
    { id: "cdefghijklm", title: "Yeng Constantino Chinito Live Shorts", channel: "Yeng Constantino", published: "1 day ago", duration: 30 },
  ];
  assert.deepEqual(rankVideos(items, song).map((v) => v.id), ["lgmRUQm-Guw", "abcdefghijk"]);
});

test("TV and radio uploads are left out, since they carry the station's logo", () => {
  const song = { title: "Chinito", artist: "Yeng Constantino" };
  const items = [
    { id: "abcdefghijk", title: "Yeng Constantino performs Chinito LIVE on Wish 107.5 Bus", channel: "Wish 107.5", duration: 240 },
    { id: "bcdefghijkl", title: "Yeng Constantino - Chinito | ASAP Natin 'To", channel: "ABS-CBN Entertainment", duration: 240 },
    { id: "cdefghijklm", title: "Yeng Constantino - Chinito (Live on Wish 107.5)", channel: "Yeng Constantino", duration: 240 },
    { id: "defghijklmn", title: "Chinito - Yeng Constantino (Official Music Video)", channel: "ABS-CBN Star Music", duration: 240 },
  ];
  assert.deepEqual(rankVideos(items, song).map((v) => v.id), ["defghijklmn"]);
});

test("the song title must stand alone, not start another song's title", () => {
  const song = { title: "Ikaw", artist: "Yeng Constantino" };
  const items = [
    { id: "abcdefghijk", title: "Ogie Alcasid, Yeng Constantino - 'Ikaw ang Aking Pahinga' Official Performance Video", channel: "ABS-CBN Star Music", duration: 240 },
    { id: "bcdefghijkl", title: "IKAW (LIVE PERFORMANCE) - YENG CONSTANTINO | 10th Anniversary Version", channel: "Yeng Constantino", published: "1y ago", duration: 240 },
    { id: "cdefghijklm", title: "Ikaw - Yeng Constantino (Music Video)", channel: "ABS-CBN Star Music", duration: 240 },
  ];
  assert.deepEqual(rankVideos(items, song).map((v) => v.id), ["cdefghijklm", "bcdefghijkl"]);
});

test("1080p wins, and an old music video gives way to a 1080p live one", () => {
  const oldMv = { id: "oldmv", kind: "music-video", published: "11 years ago", height: 1080 };
  const sdMv = { id: "sdmv", kind: "music-video", published: "1 year ago", height: 480 };
  const newMv = { id: "newmv", kind: "music-video", published: "2 years ago", height: 1080 };
  const live = { id: "live", kind: "live", published: "1 year ago", height: 1080 };
  const sdLive = { id: "sdlive", kind: "live", published: "1 month ago", height: 720 };
  const ids = (items) => items.map((item) => item.id);
  assert.deepEqual(ids(preferHD([oldMv, sdMv, live, sdLive])), ["live", "oldmv", "sdmv", "sdlive"]);
  assert.deepEqual(ids(preferHD([newMv, oldMv, live])), ["newmv", "live", "oldmv"]);
  assert.deepEqual(ids(preferHD([newMv, live], { liveFirst: true })), ["live", "newmv"]);
  assert.deepEqual(ids(preferHD([sdMv, sdLive])), ["sdmv", "sdlive"], "no 1080p: the usual order");
});

test("concerts are never picked, but studio live sessions are", () => {
  const song = { title: "Thunder", artist: "Boys Like Girls" };
  const items = [
    { id: "abcdefghijk", title: "BOYS LIKE GIRLS - THUNDER (LIVE FROM THE MGM MUSIC HALL AT FENWAY PARK)", channel: "Boys Like Girls", duration: 240 },
    { id: "bcdefghijkl", title: "Boys Like Girls - Thunder (Live Concert)", channel: "Boys Like Girls", duration: 240 },
    { id: "cdefghijklm", title: "Boys Like Girls - Thunder | Live Session", channel: "Boys Like Girls", duration: 240 },
  ];
  assert.deepEqual(rankVideos(items, song).map((v) => v.id), ["cdefghijklm"]);
  assert.ok(looksConcert("I Don't Love You (Live in Mexico City)"));
  assert.ok(!looksConcert("Yeng Live: NEW GEN | Jeepney Love Story | Yeng Constantino"));
});

test("Tower Sessions are picked first among live videos; venue gigs and arena shows are left out", () => {
  const song = { title: "Sa Ngalan Ng Pag-ibig", artist: "December Avenue" };
  const items = [
    { id: "abcdefghijk", title: "13. Sa Ngalan Ng Pag-ibig by December Avenue (LIVE AT SOCIAL HOUSE)", channel: "December Avenue", published: "1 month ago", duration: 240 },
    { id: "bcdefghijkl", title: "Sa Dulo Ng Walang Hanggan / Sa Ngalan Ng Pag-ibig (Live At The SM Mall Of Asia Arena)", channel: "December Avenue", published: "2 months ago", duration: 240 },
    { id: "cdefghijklm", title: "Sa Ngalan Ng Pag-Ibig (Tower Sessions Live)", channel: "December Avenue", published: "5 years ago", duration: 240 },
    { id: "defghijklmn", title: "December Avenue - Sa Ngalan Ng Pag-ibig | Live Session", channel: "December Avenue", published: "1 week ago", duration: 240 },
  ];
  assert.deepEqual(rankVideos(items, song).map((v) => v.id), ["cdefghijklm", "defghijklmn"]);
});

test("a duet's video on either artist's channel counts", () => {
  const song = { title: "Ahon", artist: "December Avenue & Morissette" };
  const items = [
    { id: "abcdefghijk", title: "Ahon (Tower Sessions Live)", channel: "December Avenue", duration: 240 },
    { id: "bcdefghijkl", title: "Ahon (Tower Sessions Live)", channel: "Random Uploads", duration: 240 },
  ];
  assert.deepEqual(rankVideos(items, song).map((v) => v.id), ["abcdefghijk"]);
});

test("Tower Sessions videos on the TOWERofDOOM channel are picked", () => {
  const items = (title) => [{ id: "abcdefghijk", title, channel: "TOWERofDOOM", published: "3 weeks ago", duration: 271 }];
  assert.deepEqual(rankVideos(items("December Avenue feat. Morissette - Ahon | Tower Sessions"), { title: "Ahon", artist: "December Avenue & Morissette" }).map((v) => v.kind), ["live"]);
  assert.deepEqual(rankVideos(items("December Avenue feat. Clara Benin - Fallin' | Tower Sessions"), { title: "Fallin'", artist: "December Avenue" }).map((v) => v.kind), ["live"]);
});

test("a Tower Sessions take leads for every artist, even when its sharpness isn't known yet", () => {
  const mv = { id: "mv", kind: "music-video", title: "Artist - Song (Official Music Video)", published: "3 years ago", height: 1080 };
  const tower = { id: "tower", kind: "live", title: "Artist - Song | Tower Sessions", published: "2 years ago" };
  const session = { id: "session", kind: "live", title: "Song Live Acoustic Session", published: "1 year ago", height: 1080 };
  const ids = (items) => items.map((item) => item.id);
  assert.deepEqual(ids(preferHD([mv, session, tower])), ["tower", "mv", "session"]);
  assert.deepEqual(ids(preferHD([mv, session])), ["mv", "session"]);
  assert.deepEqual(ids(preferHD([mv, session], { liveFirst: true })), ["session", "mv"]);
});
