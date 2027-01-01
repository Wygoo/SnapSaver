# Architecture and roadmap

Written for a Claude session (or a developer) that opens this project for the first time. `README.md` says how to run the app, `CLAUDE.md` holds the rules to follow. This file explains how the app works, why, and what may come next. Update it when a change makes it wrong.

## 1. What the app is

Snapchat limits free storage, so people export their "memories". The export is a set of zips where each photo or video is separate from its texts and drawings, with approximate dates. The app reads those zips, puts every memory back together and shows them in a gallery.

- **Local only.** A small web server on `127.0.0.1`, opened in a browser. No account, no cloud. The only network call is the installed app looking for a new version.
- It runs either from a terminal (`npm start`) or as an installed app for Windows and Mac, made for friends who are not technical (section 9). Both use the same server and interface.
- The person behind the project is not an expert: explain choices in plain French, and keep the interface simple.

### Vocabulary

| Word | Meaning |
|---|---|
| memory | one photo or video saved in Snapchat, with its overlay if any |
| overlay | transparent image with the texts, drawings and stickers, laid over the media. In the interface: "textes et dessins", never "calque" |
| export | one request to Snapchat. It gives several zips: `mydata~123.zip`, `mydata~123-2.zip`… |
| library | the folder where the app stores its own files (`../bibliotheque` by default) |
| registry | the `sources` table: every file already seen in a zip |
| review | a group of possible duplicates that the user has to settle |

In the interface, a memory is always called "média". "Souvenirs" only appears when quoting the Snapchat website.

## 2. What it does

| Screen | Features |
|---|---|
| **Galerie** | flashbacks (memories of this day in earlier years, one card per year, shown above the grid when there are any), grid by month, jump to a year, full screen with arrow keys, show or hide texts and drawings, town/region/country of the memory, multi-selection (click, Shift, mouse drag), delete (button or Delete key). In full screen: save a copy (a photo with its texts if they are shown, a video always without), show the file in the Explorer, delete |
| **Importer** | illustrated help to get the zips from Snapchat, native folder picker, state of each zip (already imported or not), analysis before importing, choice for memories deleted earlier, report (the page scrolls to it), dates of missing memories |
| **Doublons** | shown only when something needs an answer (also reachable from the settings): compare versions, keep one or all of them, undo the last answer, manage discarded versions (restore, compare, delete) |
| **Paramètres** (gear) | three preferences, saved on click: with/without texts, different texts, deleted memories |
| **Header** | progress of the video conversion, which runs in the background |

## 3. Technologies

| Part | Choice | Why |
|---|---|---|
| Language | TypeScript, run directly by Node 24 | no build step for the server |
| Server | Fastify 5 | small and well known |
| Database | SQLite through `node:sqlite` | one file, nothing to install. PostgreSQL was ruled out: every user would need a server |
| Zips | `yauzl` | reads the directory of a multi-gigabyte zip without extracting it |
| Images | `sharp` | thumbnails, real format of overlays |
| Videos | FFmpeg, external program | probe, first frame, H.264 conversion |
| Interface | React 19, Vite 8, `@tanstack/react-virtual` | only the visible rows of thousands of memories are drawn |
| Places | `cities.json` (GeoNames, CC BY 4.0) | offline: positions never leave the PC |
| Installed app | Electron, `electron-builder`, `electron-updater` | runs Node and shows the web interface: the code stays the same |
| Tests | Vitest, `yazl` to make fake zips | |

Node removes the types but does not transform the code: imports end in `.ts`, and `enum`, `namespace` and constructor parameter properties are not allowed.

## 4. Organisation

```
app/
  server/
    index.ts        entry point: reads the environment, starts, stops cleanly
    app.ts          createApp(options): every route, security, import state
    db.ts           the schema and ALL the SQL of the project
    library.ts      library folders, lock, file removal
    preferences.ts  the preferences, and the duplicates they settle alone
    places.ts       nearest town (regionNames.ts: French names of French regions)
    pickFolder.ts   Windows folder dialog, through pickFolder.ps1 (a file dialog when the zips must be visible)
    reveal.ts       shows a file in the Explorer
    updates.ts      what the server knows about updates (types only)
    errors.ts       UserError and userMessage(): what the user reads when something fails
    import/  scan.ts  match.ts  dedupe.ts  extract.ts  preview.ts
    media/   ffmpeg.ts  thumbs.ts  convert.ts
  desktop/
    main.ts           entry point of the installed app: window, dialogs, clean exit
    libraryFolder.ts  where the library is, asked on first launch
    moveLibrary.ts    moves the library to another folder
    updater.ts        looks for new versions on GitHub, installs them on Windows
    icon.png          made from web/icon.svg
  scripts/fetch-ffmpeg.ts   FFmpeg for the installers, with fixed checksums
  docs/             the download page (GitHub Pages)
  electron-builder.yml, .github/workflows/release.yml   how installers are made and published
  web/
    main.tsx        header, navigation between pages, polling of /api/state
    Gallery / Import / Duplicates / Settings .tsx      the pages
    Viewer / CompareDialog / DeleteDialog / DeletedDialog .tsx   windows (native <dialog>)
    Thumb / Media / Menu / Hint / SelectionBar / ZipPicker / ExportHelp .tsx   components
    Flashbacks.tsx, flashbacks.ts    the cards, and which memories they hold
    useSelection.ts, useDeleteKey.ts, useModal.ts    shared behaviour
    api.ts          fetch helpers, formats, plural()
    style.css       all the styles
    help/           anonymised screenshots of the Snapchat website
  tests/            harness.ts starts the app on a temporary library, fixtures.ts makes the zips
  dist/ out/ vendor/ release/   built interface, built desktop code, FFmpeg, installers: not in git

bibliotheque/       the library, next to app/ and outside git
  memories.db  lock.db  media/  overlays/  thumbs/  temp/
```

The interface imports only **types** from the server, never code. There is no router and no state library: `main.tsx` asks for `/api/state` every 4 s (0.7 s during an import) and passes it down.

### Routes

| Route | Role |
|---|---|
| `GET /api/state` | counts, import progress, preferences, folders |
| `POST /api/import-folder` | opens the folder dialog and remembers the choice |
| `GET /api/zips` | zips of the folder and folders extracted from zips, with their state |
| `POST /api/analyze` `{zips}` | what an import would do, without writing any memory |
| `POST /api/import` `{zips, restore}` | starts the import and answers at once (202). `restore`: deleted memories to bring back |
| `GET /api/missing` | what Snapchat lists but no zip contained, per day |
| `GET /api/memories`, `/api/memories/:id` | active memories |
| `GET /api/memories/:id/place`, `/duplicates` | place name; versions kept in its place |
| `POST /api/memories/:id/prioritize` | converts this video first |
| `POST /api/memories/:id/save` `{texts}` | asks for a folder (Downloads first), then writes a copy named after the date. `texts` merges the overlay into a photo |
| `POST /api/memories/:id/reveal` | selects the file in the Explorer |
| `POST /api/memories/delete` `{ids}` | permanent deletion from the library |
| `GET /api/duplicates`, `POST /api/duplicates/:id` `{keep}` | open reviews; answer |
| `POST /api/duplicates/undo` | reopens the last answered review. Kept in memory only, and refused after an import, a deletion or a restoration |
| `GET /api/discarded`, `POST /api/discarded/restore` `{ids}` | discarded versions |
| `POST /api/preferences` `{name, value}` | saves, and settles the duplicates concerned |
| `POST /api/library-folder` | asks for another library folder, then starts the app again (installed app only) |
| `POST /api/update` | installs the new version (installed app only) |
| `POST /api/conversion/retry` | retries failed videos |
| `GET /files/{media,overlay,thumb,deleted}/:id` | the files. `deleted`: thumbnails from the last analysis, kept in memory and never written to the library |

**Security.** The server listens on `127.0.0.1` only, and refuses requests whose `Host`, `Origin` or `Sec-Fetch-Site` is not the app: a website open in another tab must not be able to read the photos. Keep this check for every new route.

## 5. The Snapchat export

Facts learned from real exports. They explain most of the import code.

- Media are named `memories/<date>_<uuid>-main.jpg|mp4` and overlays `…-overlay.png`. **A media and its overlay may be in two different zips** of the same export, so zips are read together.
- Overlays named `.png` are often WebP: the real format is detected.
- File names only hold the day. The time comes from the zip entry, in UTC and **rounded to 2 seconds**.
- `json/memories_history.json` lists the exact second, type and position of each memory, but **not its file**. It is present only if "Exporter des fichiers JSON" was enabled. Matching uses the rounded time and the type; when several rows with different positions fit, the place is marked uncertain.
- The same uuid can come back on another date: a memory is identified by date **and** uuid.
- The music added to a photo is not in the export. It cannot be recovered.
- It is not proven that uuids stay the same from one export to the next, hence the other checks below.

## 6. How it works

### Import

1. **`scan.ts`** reads the zip directories: name, time, size and CRC, without extracting. **`folders.ts`** does the same for zips the user already extracted, one folder per zip, looked for in the chosen folder and two levels below. All of them are read together, as if they were one. A folder whose own zip is there too is not listed, and nothing changes for someone who only has zips. Two things are lost by extracting: the CRC, computed by reading the files during the analysis, and the UTC time, since each tool shifts it in its own way. The right shift is the one confirmed by Snapchat's list, then by the day in the file names; without the list, the hour may be wrong.
2. **`dedupe.ts`** gives each file a verdict, from the directories alone:

   | Verdict | When | Effect |
   |---|---|---|
   | `known` | same date, uuid, size and CRC, overlay included | skipped |
   | `identical` | same content (size and CRC) under another name | merged, the oldest date wins. SHA-256 is checked first if nothing else confirms it |
   | `doubtful` | `same_image` (same photo, other texts), `same_id` (same uuid, other content) or `same_time` (same moment as a memory absent from this export, maybe recompressed) | imported, then a review is opened |
   | `new` | the rest | imported |

3. **`match.ts`** finds the exact date and place, and counts what is missing.
4. **`extract.ts`** checks the free disk space, writes to `temp/`, makes the thumbnail, moves the files into the library, then records everything in one transaction.
5. **`preferences.ts`** settles the duplicates the user already answered for.

An interrupted import needs no repair: running it again finds the finished part as `known`. A memory absent from a new export is **never** removed.

### Conversion

HEVC videos do not play everywhere, so `convert.ts` turns them into H.264 `.mp4`, one at a time and at low priority. The video the user opens goes first. The result is checked (codec, duration, sound, dimensions) and flushed to disk before the original leaves the library. It survives closing, crashes and sleep: three attempts, and FFmpeg is stopped when it makes no progress for 3 minutes. Photos are copied as they are.

### Data

| Table | Content |
|---|---|
| `memories` | one row per memory. `status`: `active`, `discarded` (duplicate set aside, files kept), `deleted` (files removed, row kept). `convertState`: `not_needed`, `pending`, `done`, `failed` |
| `sources` | the registry. `decision`: `imported` or `merged` |
| `reviews`, `reviewItems` | groups of doubtful duplicates |
| `history` | Snapchat's official list |
| `settings` | the preferences and `importFolder` |
| `cleanup` | files to remove, written down before acting so that a crash loses nothing |

Things to know before touching them:

- A deleted memory **keeps its row**, so that the next import recognises it and asks instead of silently bringing it back.
- Dates are ISO strings in UTC, shown in the time zone of the PC.
- Files have random names; only the database links them to a memory. File paths in the database are relative to the library, which can therefore be moved.
- **Migrations.** `SCHEMA` in `db.ts` is version 1 and must never change. To change the schema, add an SQL step at the end of `MIGRATIONS`: it runs once on every library, new ones included, after a copy of the database (`memories.db.v1.bak`). A library from a newer version is refused.
- **Lock.** `lock.db` stays locked while the library is open: two apps on the same library would delete each other's files.

### Interface habits

- Always use `plural()` for a number followed by a noun: the agreement must follow the number.
- Errors: throw a `UserError` for a message the user may read. Any other error is logged and replaced by a general sentence in French.
- Running text is justified on wide windows only; titles, labels, paths and narrow columns are not.
- Scrollbars only show while they are used, then fade (`scrollbars.ts`). The address of a folder stays on one line and scrolls sideways (`FolderPath`).
- Technical words are avoided. A circled "?" (`Hint`) carries the explanations.
- Deleting is always confirmed. Preferences are saved on click, without a button.

## 7. Working on the project

- **Real data.** `../bibliotheque` and the zips are someone's real memories. Never test on them. Start a second server on a temporary library:

  ```powershell
  $env:PORT = '4399'; $env:LIBRARY = 'C:/some/temp/folder'; $env:CONVERT = 'no'; npm start
  ```

  In the Claude desktop app, `../.claude/launch.json` declares both servers: `galerie` (4321, the real library) and `essai` (4399, a sample whose path is in a temporary folder and may be gone).

  Before clicking or running a script in a browser, check that the port is 4399 and not 4321.
- `npm start` builds the interface, then serves it. Rebuilding `dist/` while an older server runs can break its open page: restart it afterwards.
- `photos aide/` holds the raw screenshots of the help. They show a real account and are ignored by git. Only the edited copies in `web/help` may be published.
- On Windows a file stays locked while something reads it. That is why `sharp.cache(false)` is set, zips are reopened for each read, and removals are retried.
- Tests replace the folder dialog and the Explorer through `createApp({ pickFolder, reveal })`.

### Decided, do not reopen without a reason

- H.264 `.mp4` is the only video format. Only the converted version is kept, as the zips remain the originals.
- Identical duplicates are merged without asking; doubtful ones are asked or follow a preference.
- No filters in the gallery (the user does not want them).
- Flashbacks are strictly day for day, in the time zone of the PC: a 29 February only comes back on a 29 February. They are computed in the interface, without a route.
- Overlays stay separate files, so that they can be hidden.

### Known limits

- Real sleep and wake-up of the PC has not been tested, only simulated failures.
- From a terminal, the folder dialog exists only on Windows. The installed app has one on both systems.
- The Mac app has never been opened on a real Mac.
- An import cannot be cancelled from the interface.
- From a terminal, the library folder can only be changed with the `LIBRARY` variable.

## 8. What may come next

**Nothing here is started or promised.** These are ideas discussed with the user: ask before beginning one, and agree on the details.

### New features

| Idea | Notes |
|---|---|
| Export photos and videos with their texts | the most useful one: files usable outside the app. Photos can already be saved one by one with their texts (`mergePhoto`). Missing: many at once, and videos with FFmpeg (they must be encoded again). Write the date and position in the metadata. Offer "with" and "without" texts |
| Favourites | a column on `memories`, a button in the viewer, a way to see only them |
| Map | positions are known, but online map tiles would reveal them to a third party. Find an offline map, or ask for consent |
| Search in the texts | the overlays are images: needs local text recognition (OCR), uncertain on handwriting and stickers |

## 9. The installed app

`desktop/main.ts` starts the server on a free port, then opens a window on it. It passes its own dialogs and updater to `createApp`. esbuild compiles it with the server into `out/main.js`.

| Subject | How it works |
|---|---|
| Library | asked on first launch (`~/SnapSaver` suggested), remembered in `config.json` in the profile folder. It survives an uninstall. If it vanishes (unplugged drive), the app asks instead of making an empty one |
| Chosen folder | used exactly as it is, never with a folder added inside. It may hold other files, which the app never touches. A folder that already has a `media`, `overlays`, `thumbs` or `temp` of its own is refused, because the app empties `temp` |
| Changing the folder | from the settings: open another library, start an empty one, or move this one. A move is written in `config.json` (`moveTo`) and done at the next start, before anything is open, so an interrupted one continues. Same drive: files are renamed. Another drive: they are copied, and the old folder is **never** deleted by the app |
| FFmpeg | shipped in `resources/ffmpeg`, a GPL build whose licence and sources are given in the files next to it |
| Windows | one-click installer, for the current user only, without administrator rights |
| Mac | one `.dmg` per processor (Apple, Intel), with a local signature only |
| Updates | checked at launch, then every 4 hours, in the GitHub releases. Windows: downloaded and installed on a click. Mac: Apple requires a paid account ($99 a year) for that, so the button only opens the download |
| Signature | none, for lack of a paid certificate. Windows and Mac show a warning, explained on the download page. Smart App Control may block the app completely. The Microsoft Store would avoid it |

### Try and publish

- `npm run desktop` opens the app without installing it. `npm run package` makes the installer of the current system in `release/`.
- The app opens the library remembered in the profile: never the real one for a test.
- To publish: `npm version patch` (or `minor`) changes `package.json` and makes the tag, then `git push --follow-tags`. GitHub makes the three installers (both Mac ones on an Intel machine, so the tests never run on an Apple chip) and publishes them together; installed apps then offer the update. **Ask the user first: it reaches everybody.**
- To try the installers without publishing, push to the `installers` branch (`git push origin main:installers`), or start the "Installers" workflow by hand on GitHub. The files are at the bottom of the page of the run.
- The download page is `docs/index.html`. File names carry no version, so its links always give the latest one.
- Linux was set aside by the user.
