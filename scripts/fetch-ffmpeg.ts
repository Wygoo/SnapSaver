// Downloads the FFmpeg programs shipped with the app, for the current system: `npm run ffmpeg`.
// Another processor can be asked for: `npm run ffmpeg -- arm64`.
// Versions and checksums are fixed: a file that changed on the server is refused.
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

const BASE = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1';
const FILES: Record<string, [name: string, output: string, sha256: string][]> = {
  'win32-x64': [
    ['ffmpeg-win32-x64.gz', 'ffmpeg.exe', '8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77'],
    ['ffprobe-win32-x64.gz', 'ffprobe.exe', 'f309e6223ad89d2fe54bccd420a7709b66fd27540674e92309578ed491a43c8d'],
    ['win32-x64.LICENSE', 'LICENSE.txt', '8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903'],
    ['win32-x64.README', 'README.txt', 'a636a7183c58006351acbaf35303c0ed85c6e1320fd4e80de453ba6157de6311'],
  ],
  'darwin-arm64': [
    ['ffmpeg-darwin-arm64.gz', 'ffmpeg', '8923876afa8db5585022d7860ec7e589af192f441c56793971276d450ed3bbfa'],
    ['ffprobe-darwin-arm64.gz', 'ffprobe', 'd986a8ec7b030899fe66a8a288ed809a3543338705a3ce178cfb85869c5d80be'],
    ['darwin-arm64.LICENSE', 'LICENSE.txt', 'cb48bf09a11f5fb576cddb0431c8f5ed0a60157a9ec942adffc13907cbe083f2'],
    ['darwin-arm64.README', 'README.txt', '05ba4b92c96605434b1aaae3eedf5a2c280c9607bf78ffca9a5b536d9af2dc6a'],
  ],
  'darwin-x64': [
    ['ffmpeg-darwin-x64.gz', 'ffmpeg', '929b375c1182d956c51f7ac25e0b2b0411fb01f6f407aa15c9758efeb4242106'],
    ['ffprobe-darwin-x64.gz', 'ffprobe', 'd4da574d6e2e197bd259b47d69cf262df9e312af24ad960444f6d806d3d4c186'],
    ['darwin-x64.LICENSE', 'LICENSE.txt', '2e1d16c72fd74e12063776371da757322f8b77589386532f4fd8634bde7de1af'],
    ['darwin-x64.README', 'README.txt', 'e88a0325f8e5b75210355e37341824f074d3cd82def2125be54c914b62848a36'],
  ],
};

const system = `${process.platform}-${process.argv[2] ?? process.arch}`;
const files = FILES[system];
if (!files) throw new Error(`No FFmpeg for ${system}`);
const vendor = join(import.meta.dirname, '..', 'vendor');
const folder = join(vendor, 'ffmpeg');
mkdirSync(folder, { recursive: true });
copyFileSync(join(import.meta.dirname, '..', 'server', 'pickFolder.ps1'), join(vendor, 'pickFolder.ps1'));

const stamp = join(folder, 'checksums.txt');
const wanted = files.map(([, , sha]) => sha).join('\n');
if (existsSync(stamp) && readFileSync(stamp, 'utf8') === wanted) {
  console.log('FFmpeg: already there');
} else {
  await Promise.all(files.map(async ([name, output, sha256]) => {
    const response = await fetch(`${BASE}/${name}`);
    if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
    const data = Buffer.from(await response.arrayBuffer());
    if (createHash('sha256').update(data).digest('hex') !== sha256) throw new Error(`${name}: unexpected content`);
    writeFileSync(join(folder, output), name.endsWith('.gz') ? gunzipSync(data) : data);
    if (!output.includes('.')) chmodSync(join(folder, output), 0o755);
  }));
  writeFileSync(stamp, wanted);
  console.log('FFmpeg: downloaded');
}
