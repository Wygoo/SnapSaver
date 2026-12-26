// Appels à FFmpeg. Les chemins sont configurables pour pouvoir l'embarquer plus tard dans le .exe.
import { spawn } from 'node:child_process';
import { constants, setPriority } from 'node:os';

const FFMPEG = process.env.FFMPEG_PATH ?? 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH ?? 'ffprobe';

function exec(command: string, args: string[], options: { signal?: AbortSignal; low?: boolean } = {}) {
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], signal: options.signal });
    if (options.low && child.pid) {
      try {
        setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
      } catch { /* le processus est peut-être déjà terminé */ }
    }
    const out: Buffer[] = [];
    let errors = '';
    let failure: Error | undefined;
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => { errors = (errors + chunk).slice(-2000); });
    child.on('error', (error) => { failure = error; if (!child.pid) reject(error); });
    // « close » et non « exit » : sous Windows, les fichiers ne sont libérés qu'à ce moment-là.
    child.on('close', (code) => {
      if (failure) reject(failure);
      else if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(errors.trim() || `${command} s'est arrêté (code ${code})`));
    });
  });
}

export interface VideoInfo { codec: string; width: number; height: number; duration: number; hasAudio: boolean }

interface ProbeStream {
  codec_type: string; codec_name: string; width: number; height: number;
  side_data_list?: { rotation?: number }[];
}

export async function probe(file: string): Promise<VideoInfo> {
  const json = await exec(FFPROBE, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]);
  const data = JSON.parse(json.toString('utf8')) as { streams: ProbeStream[]; format: { duration?: string } };
  const video = data.streams.find((s) => s.codec_type === 'video');
  if (!video) throw new Error('Aucune image dans cette vidéo');
  const rotation = video.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0;
  const turned = Math.abs(rotation) % 180 === 90;
  return {
    codec: video.codec_name,
    width: turned ? video.height : video.width,
    height: turned ? video.width : video.height,
    duration: Number(data.format.duration ?? 0),
    hasAudio: data.streams.some((s) => s.codec_type === 'audio'),
  };
}

/** Première image de la vidéo, déjà dans le bon sens. */
export const firstFrame = (file: string) =>
  exec(FFMPEG, ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-']);

export const toH264 = (input: string, output: string, signal: AbortSignal) =>
  exec(FFMPEG, [
    '-v', 'error', '-y', '-i', input, '-map', '0:v:0', '-map', '0:a?', '-map_metadata', '0',
    '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2:out_range=tv,format=yuv420p', '-color_range', 'tv',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'copy',
    '-movflags', '+faststart', '-f', 'mp4', output,
  ], { signal, low: true });

export async function checkFfmpeg() {
  await Promise.all([exec(FFMPEG, ['-version']), exec(FFPROBE, ['-version'])]).catch(() => {
    throw new Error('FFmpeg est introuvable. Installe-le, puis relance l’application.');
  });
}
