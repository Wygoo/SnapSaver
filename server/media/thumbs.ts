import sharp from 'sharp';

// Without this, Windows keeps the files locked and they can no longer be moved.
sharp.cache(false);

const WIDTH = 360;

export async function imageSize(file: string) {
  const { width, height, orientation = 1 } = await sharp(file).metadata();
  return orientation >= 5 ? { width: height, height: width } : { width, height };
}

/** The real overlay format: Snapchat names ".png" files that are often WebP. */
export async function overlayFormat(file: string) {
  const { format } = await sharp(file).metadata();
  if (format !== 'png' && format !== 'webp') throw new Error(`Format de calque inattendu : ${format}`);
  return format;
}

/** The photo at full size with its texts and drawings, as a JPEG. */
export async function mergePhoto(photo: string, overlay: string) {
  const { data, info } = await sharp(photo).rotate().flatten().keepIccProfile().png({ compressionLevel: 1 }).toBuffer({ resolveWithObject: true });
  const layer = await sharp(overlay).resize(info.width, info.height, { fit: 'fill' }).png().toBuffer();
  return sharp(data).composite([{ input: layer }]).keepIccProfile().jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer();
}

/** Thumbnail with the texts and drawings laid on top. */
export async function makeThumb(image: string | Buffer, overlay: string | null, output: string) {
  const { data, info } = await sharp(image).rotate().resize({ width: WIDTH }).flatten()
    .toBuffer({ resolveWithObject: true });
  const layers = overlay
    ? [{ input: await sharp(overlay).resize(info.width, info.height, { fit: 'fill' }).png().toBuffer() }]
    : [];
  await sharp(data).composite(layers).webp({ quality: 78 }).toFile(output);
}
