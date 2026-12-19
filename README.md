# Subtitle Extractor

> Save the subtitles of the episode you are watching as a file.

Subtitle Extractor adds a **Subtitle Extractor** tab to the player's **Preferences**. It lists the subtitle tracks inside the episode you are watching; you pick one, press **Extract**, and it is saved to the folder you chose.

| | |
| --- | --- |
| **ID** | `subtitle-extractor` |
| **Author** | Naluks |
| **Language** | Multi-language, written in JavaScript |
| **Manifest URL** | `https://raw.githubusercontent.com/Naluks/seanime-subtitle-extractor/main/subtitle-extractor.json` |
| **Website** | https://github.com/Naluks/seanime-subtitle-extractor |

## Features

- **Reads the tracks for you.** Every subtitle track of the video is listed with its language, name, format and whether it is the default or forced one.
- **Keeps the original format.** The track is copied as it is: ASS stays `.ass`, SRT stays `.srt`, WebVTT stays `.vtt`. Image subtitles (PGS) are saved as `.sup`.
- **Its own subfolders.** Files go to `<your folder>/<anime name>/<language name>/` (for example `Frieren/English/`), named like `Anime title - 03 - eng Full.ass`, so every anime and language stays apart.
- **Its own settings.** The folder is typed in the tab and remembered.
- Works for local files and for videos streamed by Seanime itself.

## Requirements

- **Seanime 3.x** with plugin support.
- **ffmpeg** installed and available on your PATH (try `ffmpeg -version` in a terminal).

## Recommended companions

- [Entry Page Tools](https://github.com/Naluks/seanime-entry-page-tools): its own tab in the same Preferences window holds the skip button settings.

## Installation

1. In Seanime, open **Extensions**.
2. Click **Add extension** and paste this manifest URL:

   ```
   https://raw.githubusercontent.com/Naluks/seanime-subtitle-extractor/main/subtitle-extractor.json
   ```

3. Click **Find**, then **Install**.
4. Open the plugin's permission prompt and **grant every permission** it lists.
5. Reload the page (**Ctrl+R**) so the plugin starts.

## Permissions

| Permission | Why it is needed |
| --- | --- |
| `playback` | Sees which video is playing and its subtitle tracks. |
| `storage` | Remembers the folder you chose. |
| `system` + read paths (`$SEANIME_ANIME_LIBRARY`, Home, Downloads, Desktop, Documents) | Lets ffmpeg read the video file. |
| `system` + write paths (Home, Downloads, Desktop, Documents) | Lets ffmpeg save the subtitle file and the plugin create the folder. |
| Command `ffmpeg` | Runs only with the fixed arguments `-y -v error -nostats -progress pipe:1 -i <video> -map 0:s:<n> -c copy <output file>`. |
| `dom-script-manipulation` (unsafe flag) | Adds the tab to the player Preferences and reacts to its buttons. |

## How to use it

1. Play an episode.
2. Open the player **Preferences** and choose the **Subtitle Extractor** tab.
3. Type a folder (for example `C:\Users\you\Downloads\Subtitles`) the first time.
4. Press **Extract** next to the track you want. You can close Preferences and keep watching: a message appears in the player when it is saved. It is saved in `<folder>/<anime name>/<language>/`.

## Good to know

- The folder must be inside your Home, Downloads, Desktop or Documents folder (a Seanime rule: the plugin can only write where its permissions say). A folder on another drive is refused.
- The video must be a local file in your Home, Downloads, Desktop, Documents or anime library folder, or a video streamed by Seanime (torrent streaming). Any other place is refused.
- **Torrent streams are risky.** ffmpeg has to read the whole file through Seanime to find every subtitle, which downloads all of it and can make Seanime very slow or freeze. That is why it is off until you tick "Allow extracting from a torrent stream". Local files are fast and safe; for streams, wait until the episode is downloaded, or use a Cancel button if it drags.
- Fonts attached to the video are not extracted, so an ASS file may need the same fonts installed to look right.

## Changelog

- **1.3.1** - Fixed the Subtitle Extractor tab in the player Preferences copying another plugin's tab (and its behaviour) when several plugins add tabs.
- **1.3.0** - Torrent-streamed episodes are now extracted from the downloaded file on disk (Seanime's torrent streaming folder, `<temp>/seanime/torrentstream` by default, changeable in the tab) instead of through Seanime's player stream, which is what froze Seanime. Reading through Seanime is still available as a risky fallback. New read permission: Temp folder. Reload and grant the permissions again.
- **1.2.0** - Progress bar while extracting (a moving bar when the video length is unknown). New command arguments, so reload and grant the permissions again.
- **1.1.1** - A message appears in the player when an extraction finishes or fails, so you can close Preferences and keep watching while it runs.
- **1.1.0** - Torrent streams are off by default (reading one made Seanime freeze): turn on "Allow extracting from a torrent stream" in the tab to try it; a Cancel button stops a running extraction. The language folder now uses one name per language (English for en, eng and en-US; Portuguese (Brazil) for pt-BR...) and an existing anime or language folder is reused whatever its capitals, so every episode goes to the same place.
- **1.0.2** - Videos streamed by Seanime (torrent streaming) can now be extracted; before, they were wrongly reported as not extractable.
- **1.0.1** - Subtitles are saved in a subfolder named after the anime, then one named after the language.
- **1.0.0** - First version.

## More plugins by Naluks

See https://github.com/Naluks

---
Made by [Naluks](https://github.com/Naluks). Found a bug or have an idea? [Open an issue](https://github.com/Naluks/seanime-subtitle-extractor/issues).
