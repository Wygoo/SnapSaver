// Shows a file in the Windows Explorer.
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { UserError } from './errors.ts';

export type Reveal = (file: string) => Promise<void>;

export const reveal: Reveal = (file) => new Promise((done, reject) => {
  if (process.platform !== 'win32') return reject(new UserError('L’ouverture du dossier ne marche que sous Windows.'));
  // Explorer has its own syntax: the quotes go around the path only. A Windows path never contains any.
  const explorer = spawn('explorer.exe', [`/select,"${resolve(file)}"`], { windowsVerbatimArguments: true, detached: true, stdio: 'ignore' });
  explorer.once('error', () => reject(new UserError('Le dossier n’a pas pu s’ouvrir.')));
  // Its exit code says nothing: it is 1 even when the window opens.
  explorer.once('spawn', () => { explorer.unref(); done(); });
});
