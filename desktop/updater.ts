// Looks for new versions in the GitHub releases of the project. This is the only network call of the app,
// and it sends nothing about the user or the library.
import { app, shell } from 'electron';
import electronUpdater from 'electron-updater';
import type { Updater, UpdateStatus } from '../server/updates.ts';

const RELEASES = 'https://github.com/Wygoo/SnapSaver/releases/latest';
const LATEST = 'https://api.github.com/repos/Wygoo/SnapSaver/releases/latest';
const EVERY = 4 * 60 * 60 * 1000;

/** "1.10.0" is newer than "1.9.2". */
export function isNewer(candidate: string, current: string) {
  const [a, b] = [candidate, current].map((v) => v.split('.').map(Number)) as [number[], number[]];
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
}

export interface Hooks {
  /** While true, a downloaded update waits for the user instead of restarting the app. */
  isBusy: () => boolean;
  /** Closes the library before the installer replaces the app. */
  beforeInstall: () => Promise<void>;
}

export function createUpdater(hooks: Hooks): Updater & { start: () => void } {
  return process.platform === 'darwin' ? macUpdater() : windowsUpdater(hooks);
}

function repeat(check: () => Promise<unknown>) {
  // Being offline is normal: the next check will do.
  const run = () => { check().catch((error: Error) => console.error('Recherche de mise à jour :', error.message)); };
  run();
  setInterval(run, EVERY).unref();
}

function windowsUpdater({ isBusy, beforeInstall }: Hooks) {
  const { autoUpdater } = electronUpdater;
  let status: UpdateStatus | null = null;
  autoUpdater.autoDownload = false;
  autoUpdater.logger = null;
  autoUpdater.on('error', (error) => {
    console.error('Mise à jour :', error.message);
    if (status?.stage === 'downloading') status = { ...status, stage: 'failed' };
  });
  autoUpdater.on('update-available', ({ version }) => {
    if (!status || status.version !== version) status = { version, stage: 'available', percent: 0 };
  });
  autoUpdater.on('download-progress', ({ percent }) => {
    if (status?.stage === 'downloading') status = { ...status, percent: Math.floor(percent) };
  });
  autoUpdater.on('update-downloaded', ({ version }) => {
    status = { version, stage: 'ready', percent: 100 };
    if (!isBusy()) void restart();
  });
  async function restart() {
    await beforeInstall();
    autoUpdater.quitAndInstall(false, true); // not silent: replacing the files can take a minute, so show the progress
  }
  return {
    version: app.getVersion(),
    status: () => status,
    install() {
      if (!status || status.stage === 'downloading') return;
      if (status.stage === 'ready') return void restart();
      status = { ...status, stage: 'downloading', percent: 0 };
      autoUpdater.downloadUpdate().catch(() => {}); // already reported by the "error" event
    },
    start: () => repeat(async () => {
      if (status?.stage !== 'downloading' && status?.stage !== 'ready') await autoUpdater.checkForUpdates();
    }),
  };
}

/** macOS only lets signed apps replace themselves. Without a paid Apple account, the app opens the download instead. */
function macUpdater() {
  let status: UpdateStatus | null = null;
  return {
    version: app.getVersion(),
    status: () => status,
    install() {
      void shell.openExternal(`${RELEASES}/download/SnapSaver-Mac-${process.arch}.dmg`);
    },
    start: () => repeat(async () => {
      const response = await fetch(LATEST, { signal: AbortSignal.timeout(20_000) });
      if (!response.ok) throw new Error(`GitHub a répondu ${response.status}`);
      const version = ((await response.json()) as { tag_name: string }).tag_name.replace(/^v/, '');
      if (isNewer(version, app.getVersion())) status = { version, stage: 'manual', percent: 0 };
    }),
  };
}
