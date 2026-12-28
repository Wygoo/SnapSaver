// Entry point of the installed app: the same server as `npm start`, shown in its own window.
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { app, BrowserWindow, dialog, Menu, powerSaveBlocker, shell, type OpenDialogOptions } from 'electron';
import { createApp } from '../server/app.ts';
import { UserError } from '../server/errors.ts';
import { checkFfmpeg } from '../server/media/ffmpeg.ts';
import { windowsPicker, type PickFolder } from '../server/pickFolder.ts';
import { changeLibrary, findLibrary, isLibrary, readConfig, saveConfig, type Ask } from './libraryFolder.ts';
import { moveLibrary } from './moveLibrary.ts';
import { createUpdater } from './updater.ts';

const NAME = 'SnapSaver';
/** Files that must stay outside the archive of the app, because other programs run or read them. */
const resources = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'vendor');
const program = (name: string) => join(resources, 'ffmpeg', process.platform === 'win32' ? `${name}.exe` : name);

let window: BrowserWindow | null = null;
let server: Awaited<ReturnType<typeof createApp>> | null = null;
let closing: Promise<void> | null = null;

const closeServer = () => (closing ??= server ? server.app.close() : Promise.resolve());

async function openDialog(options: OpenDialogOptions) {
  const { filePaths } = await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options));
  return filePaths[0] ?? null;
}

const pickFolder: PickFolder = async (request, signal) => {
  // Electron's folder dialog hides files on Windows, and seeing the zips helps to find the right folder.
  if (request.purpose === 'zips' && process.platform === 'win32') return windowsPicker(join(resources, 'pickFolder.ps1'))(request, signal);
  return request.purpose === 'zips'
    ? openDialog({ title: 'Choisis le dossier qui contient tes zips', message: 'Choisis le dossier qui contient tes zips', defaultPath: request.start, buttonLabel: 'Choisir ce dossier', properties: ['openDirectory'] })
    : openDialog({ title: 'Choisis où enregistrer', message: 'Choisis où enregistrer', defaultPath: app.getPath('downloads'), buttonLabel: 'Enregistrer ici', properties: ['openDirectory', 'createDirectory'] });
};

/** The port is part of the security check of the server, so it must be known before creating it. */
const freePort = () => new Promise<number>((resolve, reject) => {
  const probe = createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as AddressInfo;
    probe.close(() => resolve(port));
  });
});

function openWindow(url: string) {
  window = new BrowserWindow({
    title: NAME, width: 1280, height: 860, minWidth: 480, minHeight: 480, backgroundColor: '#14140f', autoHideMenuBar: true,
  });
  window.on('page-title-updated', (event) => event.preventDefault());
  // Links open in the browser of the user. The window itself never leaves the app.
  window.webContents.setWindowOpenHandler(({ url: link }) => {
    if (link.startsWith('https://')) void shell.openExternal(link);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event) => { if (!event.url.startsWith(`${url}/`)) event.preventDefault(); });
  window.webContents.session.setPermissionRequestHandler((_contents, permission, answer) => answer(permission === 'fullscreen'));
  window.on('close', (event) => {
    if (closing || !server?.isImporting()) return;
    const answer = dialog.showMessageBoxSync(window!, {
      type: 'question', title: NAME, message: 'Un import est en cours. Quitter quand même ?', noLink: true,
      detail: 'Rien ne sera perdu : relance l’import plus tard, il reprendra où il en était.', buttons: ['Continuer l’import', 'Quitter'], defaultId: 0, cancelId: 0,
    });
    if (answer === 0) event.preventDefault();
  });
  window.on('closed', () => { window = null; });
  void window.loadURL(url);
}

const ask: Ask = {
  choose: async ({ message, detail, buttons }) => {
    const options = { type: 'question' as const, title: NAME, message, detail, buttons, defaultId: 0, cancelId: buttons.length - 1, noLink: true };
    return (await (window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options))).response;
  },
  folder: () => openDialog({ title: 'Où ranger tes photos et vidéos ?', message: 'Où ranger tes photos et vidéos ?', buttonLabel: 'Choisir ce dossier', properties: ['openDirectory', 'createDirectory'] }),
};

/** A small window shown while the library is copied to another drive. It cannot be closed. */
function progressWindow() {
  const html = `<!doctype html><meta charset="utf-8"><body style="margin:0;padding:1.5rem;background:#14140f;color:#f4f1e4;font:1rem/1.5 system-ui">
    <p style="margin:0 0 .75rem">Copie de tes photos et vidéos…</p><progress max="100" value="0" style="width:100%"></progress>
    <p style="color:#b9b5a3;font-size:.9rem">Garde l’ordinateur allumé. L’application s’ouvrira à la fin.</p>`;
  const view = new BrowserWindow({ title: NAME, width: 460, height: 210, resizable: false, closable: false, autoHideMenuBar: true, backgroundColor: '#14140f' });
  void view.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  let shown = -1;
  return {
    show(percent: number) {
      if (percent === shown) return;
      shown = percent;
      view.setProgressBar(percent / 100);
      view.webContents.executeJavaScript(`document.querySelector('progress').value = ${percent}`).catch(() => {});
    },
    close: () => view.destroy(),
  };
}

/** Finishes a move asked from the settings. An interrupted one starts again where it was. */
async function finishMove(config: string) {
  const { library, moveTo } = readConfig(config);
  if (!library || !moveTo) return;
  while (!isLibrary(moveTo)) {
    if (!isLibrary(library)) return; // unplugged: findLibrary asks what to do, and the move waits
    let progress: ReturnType<typeof progressWindow> | null = null;
    const awake = powerSaveBlocker.start('prevent-app-suspension');
    let problem = '';
    let copied = false;
    try {
      ({ copied } = await moveLibrary(library, moveTo, (percent) => (progress ??= progressWindow()).show(percent)));
    } catch (error) {
      console.error(error);
      problem = error instanceof UserError ? error.message : 'Un fichier n’a pas pu être copié.';
    } finally {
      powerSaveBlocker.stop(awake);
      (progress as ReturnType<typeof progressWindow> | null)?.close();
    }
    if (problem) {
      const answer = await ask.choose({
        message: 'Tes photos et vidéos n’ont pas pu être déplacées',
        detail: `${problem}\n\nRien n’est perdu : elles sont toujours ici :\n${library}`, buttons: ['Réessayer', 'Garder l’ancien dossier'],
      });
      if (answer === 0) continue;
      return saveConfig(config, library);
    }
    if (copied) {
      await dialog.showMessageBox({
        type: 'info', title: NAME, message: 'Tes photos et vidéos sont copiées', buttons: ['OK'],
        detail: `Elles sont maintenant ici :\n${moveTo}\n\nPar sécurité, l’ancien dossier n’a pas été effacé. Quand tu auras vérifié ta galerie, tu pourras le supprimer :\n${library}`,
      });
    }
  }
  saveConfig(config, moveTo);
}

async function start() {
  await app.whenReady();
  if (process.platform === 'win32') Menu.setApplicationMenu(null);
  process.env.FFMPEG_PATH = program('ffmpeg');
  process.env.FFPROBE_PATH = program('ffprobe');
  await checkFfmpeg();

  const config = join(app.getPath('userData'), 'config.json');
  await finishMove(config);
  const library = await findLibrary(config, join(app.getPath('home'), NAME), ask);
  if (!library) return app.quit();

  const port = await freePort();
  const updater = createUpdater({ isBusy: () => server?.isImporting() ?? false, beforeInstall: closeServer });
  server = await createApp({
    port, library, defaultFolder: app.getPath('downloads'), web: join(app.getAppPath(), 'dist'),
    pickFolder, reveal: async (file) => shell.showItemInFolder(file), updater,
    changeLibrary: async () => {
      const changed = await changeLibrary(config, library, ask);
      // Starting again is the surest way to let go of every file of the old library. The page first gets its answer.
      if (changed) setTimeout(() => { app.relaunch(); app.quit(); }, 300);
      return changed;
    },
  });
  await server.app.listen({ host: '127.0.0.1', port });
  openWindow(`http://127.0.0.1:${port}`);
  if (app.isPackaged) updater.start();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on('window-all-closed', () => { if (server) app.quit(); });
  // Lets a video conversion stop cleanly and the database close before leaving.
  // exit() and not quit(): Electron ignores a quit() that comes too early after this one was held back,
  // and the app would stay there without a window.
  app.on('will-quit', (event) => {
    event.preventDefault();
    void closeServer().catch(console.error).finally(() => app.exit());
  });
  start().catch((error: Error) => {
    console.error(error);
    dialog.showErrorBox(NAME, error instanceof UserError ? error.message : `L’application n’a pas pu démarrer.\n\n${error.message}`);
    app.quit();
  });
}
