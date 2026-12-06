import { DESIGN_IMAGE_LIMIT, IMAGE_LIMIT } from '../../image-limits.js';

export function selectImportImages(images: ReadonlyMap<string, Uint8Array>): { images: Array<[string, Uint8Array]>; skippedImages: number; skippedBytes: number } {
  const kept: Array<[string, Uint8Array]> = [];
  let total = 0;
  let skippedImages = 0;
  let skippedBytes = 0;
  for (const [hash, bytes] of [...images].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    if (bytes.byteLength > IMAGE_LIMIT || total + bytes.byteLength > DESIGN_IMAGE_LIMIT) {
      skippedImages += 1;
      skippedBytes += bytes.byteLength;
      continue;
    }
    kept.push([hash, bytes]);
    total += bytes.byteLength;
  }
  return { images: kept, skippedImages, skippedBytes };
}
