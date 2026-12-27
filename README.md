# Snapchat memories gallery

Give it the zips exported by Snapchat: the app puts each photo and video back together with its texts and drawings, then shows them in a gallery. Everything stays on your PC. The interface is in French.

## Install

Download the app for Windows or Mac from the [download page](https://wygoo.github.io/SnapSaver/). Nothing else is needed.

## Run from the source

You need [Node 24](https://nodejs.org) or later, and [FFmpeg](https://ffmpeg.org).

```powershell
npm install
npm start
```

Then open http://127.0.0.1:4321.

## Where files go

- **Your zips** are only read. Keep them: they are your only originals.
- **`../bibliotheque/`** is the library: photos and videos (`media`), texts and drawings (`overlays`), thumbnails (`thumbs`) and the `memories.db` database.

Optional environment variables: `PORT`, `LIBRARY`, `FFMPEG_PATH`, `FFPROBE_PATH`, `CONVERT=no`.

## Sleep, closing, crashes

Video conversion resumes by itself when the app reopens or the PC wakes up. The original is removed from the library only once the converted version has been checked and written to disk. An interrupted import is started again from the "Importer" tab: it only does what is missing.

## How it works

| File | Role |
|---|---|
| `server/import/scan.ts` | reads the zip directories and pairs each media with its overlay |
| `server/import/match.ts` | recovers the exact time and place, counts missing memories |
| `server/import/dedupe.ts` | sorts: already known, identical, doubtful or new |
| `server/import/extract.ts` | extracts only what is new |
| `server/media/convert.ts` | converts HEVC videos to H.264 in the background |
| `server/import/preview.ts` | shows deleted memories found in the zips |
| `server/reveal.ts` | shows a file in the Explorer (Windows only) |
| `server/pickFolder.ts` | opens the Windows folder picker (Windows only) |
| `server/places.ts` | names the nearest town from a local list, without any online service |
| `server/preferences.ts` | applies your preferences to duplicates |
| `server/db.ts` | the SQLite database, with all the SQL |
| `desktop/` | the installed app: window, first launch, updates |
| `web/` | the React interface |

Town names come from [GeoNames](https://www.geonames.org) (CC BY 4.0), through the `cities.json` package.

`ARCHITECTURE.md` goes further: the import rules, the database, the decisions and the roadmap.

## Develop

`npm run desktop` opens the desktop app, `npm run package` makes its installer. `npm test` runs the tests, `npm run types` checks the types. To edit the interface live: `npm run server` and `npm run dev` in two terminals.
