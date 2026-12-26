import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';
import { checkFfmpeg } from './media/ffmpeg.ts';

const project = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const folder = resolve(project, '..');
const port = Number(process.env.PORT ?? 4321);

try {
  await checkFfmpeg();
  const { app } = await createApp({
    port,
    library: process.env.BIBLIOTHEQUE ?? resolve(folder, 'bibliotheque'),
    defaultFolder: folder,
    web: resolve(project, 'dist'),
    convert: process.env.CONVERSION !== 'non',
  });
  await app.listen({ host: '127.0.0.1', port });
  console.log(`\n  Galerie prête : http://127.0.0.1:${port}\n  Ctrl+C pour arrêter.\n`);
  let closing = false;
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK'] as const) {
    process.on(signal, () => {
      if (closing) return;
      closing = true;
      void app.close().finally(() => process.exit(0));
    });
  }
} catch (error) {
  const { code, message } = error as NodeJS.ErrnoException;
  console.error(code === 'EADDRINUSE' ? `L’application tourne déjà : http://127.0.0.1:${port}` : message);
  process.exit(1);
}
