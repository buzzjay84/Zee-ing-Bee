// Overrides src/mobile-remote/tv.js in the TV build only.
// driveIndexId: the Google Drive file ID of drive-index.json, shared "Anyone with the link".
// That file maps each file name to its own Drive file ID, for example:
//   { "manifest.json": "1AbC...", "backgrounds.json": "1DeF...", "songs-01.zip": "1GhI..." }
// manifest.json and backgrounds.json are the same files as on the GitHub "songs" release.
// To add songs later, upload the pack and edit drive-index.json and manifest.json in place
// (Drive keeps a file's ID when you replace its content), so the TV app needs no rebuild.
// A file the index doesn't list (e.g. backgrounds.json and the .mp4 videos) comes from the GitHub release.
// The "ZeengingBee Songs" Drive folder. Left empty, the TV downloads from the GitHub "songs" release like the phone does.
window.ZB_TV = { driveIndexId: "1YflqXMRqbxqbS4hG9V5cNlcCQ0RZCBKT" };
