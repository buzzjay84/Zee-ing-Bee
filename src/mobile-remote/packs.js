// Downloads the song packs from the same place as the desktop's src/main/pack-downloader.js,
// so the phone can sing without ever meeting a desktop.
// Each pack zip is kept whole in IndexedDB and songs are inflated out of it on demand,
// so the phone stores ~the download size instead of every extracted file.
const DB_NAME = "zb-packs";
const RETRY_MS = 30000;
const STALL_MS = 60000;
const SOUND_BANK = { name: "GeneralUser GS.sf2", url: "https://raw.githubusercontent.com/mrbumpy409/GeneralUser-GS/main/GeneralUser-GS.sf2" };
const SONG_FILE = /\.(mid|midi|kar)$/i;
const FIRST_NUMBER = 10001;

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      for (const store of ["packs", "meta"]) request.result.createObjectStore(store);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function idb(db, store, mode, run) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = run(tx.objectStore(store));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
  });
}
const idbGet = (db, store, key) => idb(db, store, "readonly", (s) => s.get(key));
const idbSet = (db, store, key, value) => idb(db, store, "readwrite", (s) => s.put(value, key));

/** Lists a zip's files from its central directory: name, compression method and where the data sits. */
export function readZipEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("Not a zip file");
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error("Damaged zip directory");
    const nameLength = view.getUint16(at + 28, true);
    entries.push({
      name: new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength)),
      method: view.getUint16(at + 10, true),
      compressedSize: view.getUint32(at + 20, true),
      offset: view.getUint32(at + 42, true),
    });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return entries;
}

/** Inflates one entry found by readZipEntries. */
export async function readZipEntry(blob, entry) {
  const header = new DataView(await blob.slice(entry.offset, entry.offset + 30).arrayBuffer());
  const start = entry.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
  const data = blob.slice(start, start + entry.compressedSize);
  if (entry.method === 0) return data.arrayBuffer();
  if (entry.method !== 8) throw new Error("Unsupported zip compression");
  return new Response(data.stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer();
}

/** Same as the desktop's library.parseFileName: "Title - Artist.kar" → { title, artist }. */
function parseFileName(file) {
  const base = file.split("/").pop().replace(/\.[^.]+$/, "").replace(/_/g, " ").trim().replace(/^\d{5}\s+-\s+/, "");
  const dash = base.indexOf(" - ");
  if (dash === -1) return { title: base, artist: "" };
  return { title: base.slice(0, dash).trim(), artist: base.slice(dash + 3).trim() };
}

/**
 * Numbers songs the way the desktop does (bundled-songs.js + library.rescan), so a phone that
 * never met a desktop still matches the printed songbook: each song keeps the number in its
 * file name; any without one count on from the highest, in pack order then sorted path. Each
 * top-level folder of a pack is a category.
 */
export function numberSongs(packs) {
  const songs = [];
  for (const pack of [...packs].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const folders = new Map();
    for (const entry of pack.entries) {
      const parts = entry.name.split("/");
      if (parts.length < 2 || parts.some((p) => p.startsWith(".")) || !SONG_FILE.test(entry.name)) continue;
      if (!folders.has(parts[0])) folders.set(parts[0], []);
      folders.get(parts[0]).push(entry);
    }
    for (const folder of [...folders.keys()].sort()) {
      // The desktop sorts full Windows paths, where the separator is a backslash.
      const files = folders.get(folder).map((entry) => ({ entry, key: entry.name.replace(/\//g, "\\") }));
      files.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      for (const { entry } of files) {
        songs.push({ number: packNumber(entry.name), ...parseFileName(entry.name), category: folder.replace(/^\d+\s+/, ""), pack: pack.name, entry });
      }
    }
  }
  // Same as the desktop's library.rescan: the number in the file name, then counting on from the highest.
  let next = songs.reduce((highest, song) => Math.max(highest, song.number ?? 0), FIRST_NUMBER - 1) + 1;
  for (const song of songs) song.number ??= next++;
  return songs;
}

/** The five-digit number a pack song carries in its file name ("10888 - Title - Artist.mid"), or null. */
function packNumber(name) {
  return Number(name.split("/").pop().match(/^(\d{5})\s+-\s+/)?.[1]) || null;
}

/**
 * GitHub release downloads send no CORS headers, so inside the app they go through Android's
 * own HTTP stack instead of the page's fetch. No byte-level progress that way, so progress
 * moves once per pack (each is ~10 MB).
 */
async function downloadPack(url, onBytes) {
  const http = window.Capacitor?.isNativePlatform?.() && window.Capacitor.Plugins.CapacitorHttp;
  // A USB file is served by the app's own WebView server, which native HTTP can't reach.
  if (!http || url.startsWith(`${location.origin}/`)) return download(url, onBytes);
  const response = await http.request({ url, method: "GET", responseType: "arraybuffer", connectTimeout: 20000, readTimeout: STALL_MS });
  if (response.status !== 200) throw new Error(`Download failed (${response.status})`);
  const blob = await (await fetch(`data:application/octet-stream;base64,${response.data}`)).blob();
  onBytes(blob.size, blob.size);
  return blob;
}

async function sha256(blob) {
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Fetches into a Blob, calling onBytes(received) as data arrives. Gives up only when it stalls, like the desktop. */
async function download(url, onBytes) {
  const controller = new AbortController();
  let timer;
  const resetStall = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), STALL_MS);
  };
  resetStall();
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok || !response.body) throw new Error(`Download failed (${response.status})`);
    const reader = response.body.getReader();
    const chunks = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      resetStall();
      chunks.push(value);
      received += value.length;
      onBytes(received, Number(response.headers.get("Content-Length")) || 0);
    }
    return new Blob(chunks);
  } finally {
    clearTimeout(timer);
  }
}

/** Direct download link for a file shared "anyone with the link"; confirm=t skips Drive's big-file virus-scan page. */
export const driveUrl = (id) => `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`;

/** Where `name` lives in a Drive index ({"manifest.json": "<fileId>", ...}), since Drive files have IDs instead of paths. */
export function driveFileUrl(index, name) {
  const id = index?.[name];
  if (typeof id !== "string" || !/^[\w-]{10,}$/.test(id)) throw new Error(`${name} is missing from the Drive index`);
  return driveUrl(id);
}

/** driveIndexId (the TV build's tv.js) swaps the GitHub release for files in a public Google Drive folder. */
export function createPackStore(baseUrl = window.ZBPacks.PACKS_URL, driveIndexId = window.ZB_TV?.driveIndexId) {
  const dbPromise = openDb();
  let catalog = null;
  let driveIndex = null;

  let usb = null;
  let running = false;

  async function fileUrl(name) {
    if (usb) return `${usb}/${name}`;
    if (!driveIndexId) return `${baseUrl}/${name}`;
    // Read once per launch, so a pack added to the Drive folder arrives on the next start.
    driveIndex ??= JSON.parse(await (await downloadPack(driveUrl(driveIndexId), () => {})).text());
    // Files not uploaded to Drive (the background videos) still come from the GitHub release.
    if (!Object.hasOwn(driveIndex ?? {}, name)) return `${baseUrl}/${name}`;
    return driveFileUrl(driveIndex, name);
  }

  async function getCatalog() {
    // Numbered fresh from the stored packs each launch, so a numbering fix reaches phones that downloaded earlier.
    catalog ??= numberSongs(Object.entries((await idbGet(await dbPromise, "meta", "stored")) ?? {}).map(([name, pack]) => ({ name, entries: pack.entries })));
    return catalog;
  }

  async function getSongBytes(song) {
    const blob = await idbGet(await dbPromise, "packs", song.pack);
    return blob ? readZipEntry(blob, song.entry) : null;
  }

  async function getSoundBank() {
    const db = await dbPromise;
    const data = await idbGet(db, "meta", "soundbank");
    return data ? { name: SOUND_BANK.name, data } : null;
  }

  // A paired desktop with the packs is asked first: LAN is faster and needs no internet.
  let desktop = null;
  let wake = () => {};
  const fromDesktop = (name) => `${desktop.origin}/api/packs/${name}?token=${encodeURIComponent(desktop.token)}`;

  /** A USB drive's songs folder URL (or null once it's gone) comes ahead of the desktop and the internet. */
  function useUsb(url) {
    usb = url;
    wake();
  }

  /** Pairing (or null on unpairing) switches where packs come from, and ends any wait to retry. */
  function useDesktop(pairing) {
    desktop = pairing;
    if (pairing) wake();
  }

  async function fetchManifest() {
    let text;
    if (desktop && !usb) {
      try {
        const list = JSON.parse(await (await download(fromDesktop("manifest.json"), () => {})).text());
        if (Array.isArray(list) && list.length) text = JSON.stringify(list);
      } catch (error) {
        console.warn("Desktop pack list unavailable, using the internet:", error.message);
      }
    }
    text ??= await (await downloadPack(await fileUrl("manifest.json"), () => {})).text();
    const manifest = JSON.parse(text);
    if (!Array.isArray(manifest) || manifest.some((e) => !/^[\w.-]+\.zip$/.test(e.name ?? "") || !Number.isInteger(e.size) || !/^[a-f0-9]{64}$/.test(e.sha256 ?? ""))) {
      throw new Error("The song pack list is invalid");
    }
    return manifest;
  }

  /**
   * One pass: sound bank first (nothing plays without it), then every pack not stored yet.
   * onProgress({phase: "soundbank"|"songs", percent}); onSongs(catalog) after each pack.
   */
  async function syncOnce(onProgress, onSongs) {
    const db = await dbPromise;
    if (!(await idbGet(db, "meta", "soundbank"))) {
      onProgress({ phase: "soundbank", percent: 0 });
      const bank = await download(SOUND_BANK.url, (got, size) => onProgress({ phase: "soundbank", percent: size ? Math.floor((got / size) * 100) : 0 }));
      await idbSet(db, "meta", "soundbank", await bank.arrayBuffer());
    }
    const manifest = await fetchManifest();
    const stored = (await idbGet(db, "meta", "stored")) ?? {};
    const total = manifest.reduce((sum, e) => sum + e.size, 0);
    let done = manifest.filter((e) => stored[e.name]?.sha256 === e.sha256).reduce((sum, e) => sum + e.size, 0);
    const report = (received = done) => onProgress({ phase: "songs", percent: total ? Math.floor((received / total) * 100) : 100 });
    report();
    for (const entry of manifest) {
      if (stored[entry.name]?.sha256 === entry.sha256) continue;
      const onBytes = (got) => report(done + Math.min(got, entry.size));
      const verified = async (blob) => blob.size === entry.size && (await sha256(blob)) === entry.sha256 ? blob : null;
      let blob = null;
      if (desktop && !usb) blob = await download(fromDesktop(entry.name), onBytes).then(verified).catch(() => null);
      blob ??= await verified(await downloadPack(await fileUrl(entry.name), onBytes));
      if (!blob) throw new Error(`${entry.name} failed verification`);
      await idbSet(db, "packs", entry.name, blob);
      stored[entry.name] = { sha256: entry.sha256, entries: readZipEntries(new Uint8Array(await blob.arrayBuffer())) };
      await idbSet(db, "meta", "stored", stored);
      catalog = numberSongs(Object.entries(stored).map(([name, pack]) => ({ name, entries: pack.entries })));
      await idbSet(db, "meta", "catalog", catalog);
      done += entry.size;
      report();
      onSongs(catalog);
    }
  }

  /**
   * Stage background videos listed in the release's optional backgrounds.json, fetched after
   * the songs. A missing list just means no backgrounds; it never blocks singing.
   */
  async function syncBackgrounds() {
    const db = await dbPromise;
    let list;
    try {
      list = JSON.parse(await (await downloadPack(await fileUrl("backgrounds.json"), () => {})).text());
    } catch {
      return;
    }
    if (!Array.isArray(list)) return;
    for (const entry of list) {
      if (!/^[\w.-]+\.(mp4|webm)$/.test(entry?.name ?? "") || !/^[a-f0-9]{64}$/.test(entry.sha256 ?? "")) continue;
      // Re-checked per video: a paired desktop may have copied it over in the meantime.
      if (((await idbGet(db, "meta", "backgrounds")) ?? []).includes(entry.name)) continue;
      // A failed video is skipped until the next launch, so it never loops on mobile data.
      try {
        const blob = await downloadPack(await fileUrl(entry.name), () => {});
        if ((await sha256(blob)) !== entry.sha256) throw new Error("failed verification");
        await addBackground(db, entry.name, blob);
      } catch (error) {
        console.warn(`Background ${entry.name} skipped:`, error.message);
      }
    }
  }

  async function addBackground(db, name, blob) {
    await idbSet(db, "packs", `background:${name}`, blob);
    // Read fresh, since the release and the desktop can both be adding videos at once.
    const stored = (await idbGet(db, "meta", "backgrounds")) ?? [];
    if (!stored.includes(name)) await idbSet(db, "meta", "backgrounds", [...stored, name]);
  }

  /** While paired, copies the desktop's background videos over WiFi, ahead of the slower release download. */
  async function syncBackgroundsFrom(pairing) {
    const db = await dbPromise;
    const query = `token=${encodeURIComponent(pairing.token)}`;
    const names = await (await fetch(`${pairing.origin}/api/backgrounds?${query}`)).json();
    let added = 0;
    for (const name of Array.isArray(names) ? names : []) {
      if (!/^[\w.-]+\.(mp4|webm)$/.test(name) || ((await idbGet(db, "meta", "backgrounds")) ?? []).includes(name)) continue;
      const response = await fetch(`${pairing.origin}/api/background/${encodeURIComponent(name)}?${query}`);
      if (!response.ok) continue;
      await addBackground(db, name, await response.blob());
      added++;
    }
    return added;
  }

  /** The downloaded background videos, as Blobs. */
  async function getBackgrounds() {
    const db = await dbPromise;
    const names = (await idbGet(db, "meta", "backgrounds")) ?? [];
    return (await Promise.all(names.map((name) => idbGet(db, "packs", `background:${name}`)))).filter(Boolean);
  }

  /** Keeps trying until everything is here; onProgress gets {phase: "retrying"} between attempts. */
  async function syncForever(onProgress, onSongs) {
    // Called again when a USB drive turns up after an earlier sync finished; one loop at a time.
    if (running) return wake();
    running = true;
    navigator.storage?.persist?.().catch(() => {});
    try {
      for (;;) {
        try {
          await syncOnce(onProgress, onSongs);
          await syncBackgrounds();
          return onProgress({ phase: "done", percent: 100 });
        } catch (error) {
          console.warn("Song pack download failed:", error.message);
          onProgress({ phase: "retrying" });
          await new Promise((resolve) => { wake = resolve; setTimeout(resolve, RETRY_MS); });
        }
      }
    } finally {
      running = false;
    }
  }

  return { getCatalog, getSongBytes, getSoundBank, getBackgrounds, syncBackgroundsFrom, syncForever, useDesktop, useUsb };
}
