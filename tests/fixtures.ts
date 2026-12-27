// Builds small fake Snapchat exports.
import { execFileSync } from 'node:child_process';
import { createWriteStream, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import sharp from 'sharp';
import { ZipFile } from 'yazl';

export interface FakeFile { name: string; data: Buffer; time?: string }

export const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'memories-'));
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) };
};

export const jpg = (color: string) =>
  sharp({ create: { width: 90, height: 160, channels: 3, background: color } }).jpeg().toBuffer();
export const overlay = (color: string, format: 'png' | 'webp' = 'webp') =>
  sharp({ create: { width: 45, height: 80, channels: 4, background: color } }).toFormat(format, { lossless: true }).toBuffer();

export function video(codec: 'libx264' | 'libx265', audio = true, color = 'red', seconds = 1) {
  const { dir, remove } = tempDir();
  try {
    const file = join(dir, 'v.mp4');
    execFileSync(process.env.FFMPEG_PATH ?? 'ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=${color}:s=96x160:r=15:d=${seconds}`,
      ...(audio ? ['-f', 'lavfi', '-i', `sine=d=${seconds}`, '-c:a', 'aac'] : []),
      '-c:v', codec, ...(codec === 'libx265' ? ['-x265-params', 'log-level=error', '-tag:v', 'hvc1'] : []),
      '-pix_fmt', 'yuv420p', file]);
    return readFileSync(file);
  } finally {
    remove();
  }
}

export async function writeZip(path: string, files: FakeFile[]) {
  const zip = new ZipFile();
  for (const { name, data, time = '2024-01-01 10:00:00' } of files) {
    // DOS time has no time zone: these digits are written as is, like Snapchat does.
    const [y, mo, d, h, mi, s] = time.split(/[- :]/).map(Number) as [number, number, number, number, number, number];
    zip.addBuffer(data, name, { mtime: new Date(y, mo - 1, d, h, mi, s), forceDosTimestamp: true });
  }
  zip.end();
  await pipeline(zip.outputStream, createWriteStream(path));
}

export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const main = (n: number, data: Buffer, time = '2024-01-01 10:00:00', ext = 'jpg'): FakeFile =>
  ({ name: `memories/${time.slice(0, 10)}_${uuid(n).toUpperCase()}-main.${ext}`, data, time });
export const over = (n: number, data: Buffer, time = '2024-01-01 10:00:00'): FakeFile =>
  ({ name: `memories/${time.slice(0, 10)}_${uuid(n).toUpperCase()}-overlay.png`, data, time });
export const history = (rows: [date: string, type: 'Image' | 'Video', lat?: number, lon?: number][]): FakeFile => ({
  name: 'json/memories_history.json',
  data: Buffer.from(JSON.stringify({ 'Saved Media': rows.map(([date, type, lat = 0, lon = 0]) => ({
    Date: `${date} UTC`, 'Media Type': type, Location: `Latitude, Longitude: ${lat}, ${lon}`,
  })) })),
});
