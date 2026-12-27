// Asks for a folder with the Windows dialog. A web page cannot do it: browsers hide the path of what is chosen.
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { UserError } from './errors.ts';

export type PickFolder = (start: string, signal: AbortSignal) => Promise<string | null>;

export const pickFolder: PickFolder = (start, signal) => new Promise((resolve, reject) => {
  if (process.platform !== 'win32') return reject(new UserError('Le choix du dossier ne marche que sous Windows.'));
  const script = fileURLToPath(new URL('./pickFolder.ps1', import.meta.url));
  execFile('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', script], {
    windowsHide: true, signal, encoding: 'utf8',
    env: { ...process.env, PICK_START: start, PICK_TITLE: 'Choisis le dossier qui contient tes zips' },
  }, (error, output, details) => {
    if (error) {
      if (!signal.aborted) console.error(details || error);
      reject(new UserError('La fenêtre de choix du dossier n’a pas pu s’ouvrir.'));
    } else resolve(output.trim() || null);
  });
});
