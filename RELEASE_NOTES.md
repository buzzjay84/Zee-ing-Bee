# Zee-ing Bee v1.1.0

## Downloads

- **Windows:** x64 `.exe` installer.
- **macOS:** x64 `.dmg`. It runs on Intel Macs, and on M-series Macs through Rosetta (macOS offers to install Rosetta the first time).
- SHA-256 checksum files are included alongside the installers.
- **Android phone:** `Zee-ing-Bee-Mobile-v1.1.0.apk` on this release.
- **Android TV:** `Zee-ing-Bee-TV-v1.1.0.apk` on this release. Sideload it on the TV (allow "install unknown apps").

**Phone and TV: uninstall the old app once before installing v1.1.0.** Until now every release was accidentally signed with a different key, so Android refused to install an update over the old app. v1.1.0 fixes this for good, but it can't install over v1.0.11 or older. Uninstalling removes the downloaded songs, so they download again. From now on, updates install over the top and keep your songs.

## New

- **Videoke with the real music video, no vocals.** When a song's music video saves, the app automatically makes a copy with the singer's voice removed. From the song's next play, it plays that copy instead of the MIDI band, with the music video on screen. Music videos you already saved get their copy the next time their song plays. Some songs keep a faint trace of the voice.
- **Long intros show only the title.** During the intro the screen shows the song's number, title, singer and who reserved it. The lyrics appear with the count-in, about 3 seconds before the singing starts.

## Fixed

- Phone and TV updates install over the old app instead of failing with "conflicts with an existing package".
- Closing the video window during a song or music video now stops the sound too, and brings back the window with the play and stop controls.
- The TV app downloads the background videos again. They come from GitHub when they're not in the Google Drive folder.
