import sharp from 'sharp';

// Sans cela, Windows garde les fichiers verrouillés et on ne peut plus les déplacer.
sharp.cache(false);

const WIDTH = 360;

export async function imageSize(file: string) {
  const { width, height, orientation = 1 } = await sharp(file).metadata();
  return orientation >= 5 ? { width: height, height: width } : { width, height };
}

/** Le vrai format du calque : Snapchat nomme « .png » des fichiers qui sont souvent du WebP. */
export async function overlayFormat(file: string) {
  const { format } = await sharp(file).metadata();
  if (format !== 'png' && format !== 'webp') throw new Error(`Format de calque inattendu : ${format}`);
  return format;
}

/** Miniature avec les textes et dessins posés dessus. */
export async function makeThumb(image: string | Buffer, overlay: string | null, output: string) {
  const { data, info } = await sharp(image).rotate().resize({ width: WIDTH }).flatten()
    .toBuffer({ resolveWithObject: true });
  const layers = overlay
    ? [{ input: await sharp(overlay).resize(info.width, info.height, { fit: 'fill' }).png().toBuffer() }]
    : [];
  await sharp(data).composite(layers).webp({ quality: 78 }).toFile(output);
}
