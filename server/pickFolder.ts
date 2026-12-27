// Asks for a folder with the Windows dialog. A web page cannot do it: browsers hide the path of what is chosen.
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { UserError } from './errors.ts';

/** `zips`: where the exports are, with the zips visible. `save`: where to put a copy, starting from Downloads. */
export type PickRequest = { purpose: 'zips'; start: string } | { purpose: 'save' };
export type PickFolder = (request: PickRequest, signal: AbortSignal) => Promise<string | null>;

/** `script`: the path of pickFolder.ps1, which PowerShell must be able to read. */
export const windowsPicker = (script: string): PickFolder => (request, signal) => new Promise((resolve, reject) => {
  if (process.platform !== 'win32') return reject(new UserError('Le choix du dossier ne marche que sous Windows.'));
  const options = request.purpose === 'zips'
    ? { PICK_START: request.start, PICK_TITLE: 'Ouvre le dossier qui contient tes zips', PICK_FILES: 'Zips (*.zip)', PICK_NAME: 'Ce dossier', PICK_BUTTON: 'Choisir ce dossier' }
    : { PICK_START: '', PICK_TITLE: 'Choisis où enregistrer', PICK_FILES: '', PICK_NAME: '', PICK_BUTTON: 'Enregistrer ici' };
  execFile('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', script], {
    windowsHide: true, signal, encoding: 'utf8', env: { ...process.env, ...options },
  }, (error, output, details) => {
    if (error) {
      if (!signal.aborted) console.error(details || error);
      reject(new UserError('La fenêtre de choix du dossier n’a pas pu s’ouvrir.'));
    } else resolve(output.trim() || null);
  });
});

export const pickFolder = windowsPicker(fileURLToPath(new URL('./pickFolder.ps1', import.meta.url)));
