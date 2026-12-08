const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("zb", {
  openDownloadedAssets: () => ipcRenderer.invoke("assets:open"),
  listMusicVideos: () => ipcRenderer.invoke("music:list"),
  playMusicVideo: (id) => ipcRenderer.invoke("music:play", id),
  musicForSong: (songPath) => ipcRenderer.invoke("music:forSong", songPath),
  searchKaraoke: (title, artist) => ipcRenderer.invoke("karaoke:search", title, artist),
  importKaraoke: (token, videoId) => ipcRenderer.invoke("karaoke:import", token, videoId),
  mediaUrl: (songPath) => ipcRenderer.invoke("media:url", songPath),
  onKaraokeStatus: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("karaoke:status", listener);
    return () => ipcRenderer.removeListener("karaoke:status", listener);
  },
  resolveVideo: (songPath) => ipcRenderer.invoke("video:resolve", songPath),
  noVocalsUrl: (songPath) => ipcRenderer.invoke("video:noVocals", songPath),
  searchOnlineVideo: (songPath) => ipcRenderer.invoke("video:searchOnline", songPath),
  saveVideo: (songPath, videoId) => ipcRenderer.invoke("video:save", songPath, videoId),
  onVideoStatus: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("video:status", listener);
    return () => ipcRenderer.removeListener("video:status", listener);
  },
  openDisplay: () => ipcRenderer.invoke("display:open"),
  sendDisplayFrame: (data) => ipcRenderer.send("display:frame", data),
  hideDisplay: () => ipcRenderer.send("display:hide"),
  onDisplayClosed: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("display:closed", listener);
    return () => ipcRenderer.removeListener("display:closed", listener);
  },
  onDisplayFrame: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("display:frame", listener);
    return () => ipcRenderer.removeListener("display:frame", listener);
  },
  getLibrary: () => ipcRenderer.invoke("library:get"),
  onLibraryChanged: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("library:changed", listener);
    return () => ipcRenderer.removeListener("library:changed", listener);
  },
  getSongPackStatus: () => ipcRenderer.invoke("packs:status"),
  onSongPackStatus: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("packs:status", listener);
    return () => ipcRenderer.removeListener("packs:status", listener);
  },
  addFolder: () => ipcRenderer.invoke("library:addFolder"),
  removeFolder: (folderPath) => ipcRenderer.invoke("library:removeFolder", folderPath),
  rescan: () => ipcRenderer.invoke("library:rescan"),
  setSettings: (patch) => ipcRenderer.invoke("settings:set", patch),
  addSoundBank: () => ipcRenderer.invoke("soundbank:add"),
  readFile: (file) => ipcRenderer.invoke("file:read", file),
  makeSongbook: () => ipcRenderer.invoke("songbook:pdf"),
  installUpdate: () => ipcRenderer.invoke("update:install"),
  getVersion: () => ipcRenderer.invoke("app:version"),
  checkForUpdates: () => ipcRenderer.invoke("update:check"),
  onUpdateReady: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("update:ready", listener);
    return () => ipcRenderer.removeListener("update:ready", listener);
  },
  getRemoteInfo: () => ipcRenderer.invoke("remote:info"),
  pushRemoteState: (state) => ipcRenderer.invoke("remote:state", state),
  onRemoteAction: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("remote:action", listener);
    return () => ipcRenderer.removeListener("remote:action", listener);
  },
  onRemoteClients: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("remote:clients", listener);
    return () => ipcRenderer.removeListener("remote:clients", listener);
  },
});
