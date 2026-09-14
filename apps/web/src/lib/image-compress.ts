/** Scales `width`×`height` down so the longer side is at most `maxDimension`. */
export function computeTargetDimensions(
  width: number,
  height: number,
  maxDimension: number,
): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxDimension) return { width, height };

  const scale = maxDimension / longest;
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

const MAX_DIMENSION = 1600;
/** ~150 Ko target (section "Justificatifs"): a fixed quality gets close without an iterative search. */
const WEBP_QUALITY = 0.8;

/**
 * Client-side compression before upload (section "Justificatifs" of the
 * roadmap): resize to at most 1600px on the longest side, re-encode as
 * WebP. Canvas-based, so this only runs in a browser — there's nothing
 * pure left to unit test past `computeTargetDimensions` above.
 */
export async function compressImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    const { width, height } = computeTargetDimensions(bitmap.width, bitmap.height, MAX_DIMENSION);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.drawImage(bitmap, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', WEBP_QUALITY),
    );
    if (!blob) throw new Error('Image compression failed');
    return blob;
  } finally {
    bitmap.close();
  }
}
