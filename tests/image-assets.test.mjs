import { test } from 'node:test';
import assert from 'node:assert/strict';
import { imageInfo } from '../src/host/lib/image-info.ts';
import { selectImportImages } from '../dist/host/worker/import-images.js';
import { DESIGN_IMAGE_LIMIT, IMAGE_LIMIT } from '../dist/image-limits.js';

test('FEAT-016 AC-001: raster headers yield their media type and dimensions', () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
  assert.deepEqual(imageInfo(png), { mediaType: 'image/png', width: 1, height: 1 });
  assert.deepEqual(imageInfo(Buffer.from('47494638396103000400', 'hex')), { mediaType: 'image/gif', width: 3, height: 4 });
  assert.deepEqual(imageInfo(Buffer.from('ffd8ffc0000b080004000301011100ffd9', 'hex')), { mediaType: 'image/jpeg', width: 3, height: 4 });
  const webp = Buffer.alloc(30);
  webp.write('RIFF', 0); webp.write('WEBPVP8X', 8); webp.writeUIntLE(2, 24, 3); webp.writeUIntLE(3, 27, 3);
  assert.deepEqual(imageInfo(webp), { mediaType: 'image/webp', width: 3, height: 4 });
  const lossless = Buffer.alloc(25);
  lossless.write('RIFF', 0); lossless.write('WEBPVP8L', 8); lossless[20] = 0x2f; lossless.writeUInt32LE(2 | (3 << 14), 21);
  assert.deepEqual(imageInfo(lossless), { mediaType: 'image/webp', width: 3, height: 4 });
  assert.equal(imageInfo(Buffer.from('<svg/>')), undefined);
  assert.equal(imageInfo(png.subarray(0, 20)), undefined);
});

test('FEAT-016 AC-002: fig image selection sorts and enforces both caps', () => {
  const images = new Map([['z', new Uint8Array(1)], ['e', new Uint8Array(IMAGE_LIMIT + 1)], ['d', new Uint8Array(IMAGE_LIMIT)], ['c', new Uint8Array(IMAGE_LIMIT)], ['b', new Uint8Array(IMAGE_LIMIT)], ['a', new Uint8Array(IMAGE_LIMIT)]]);
  const result = selectImportImages(images);
  assert.deepEqual(result.images.map(([hash]) => hash), ['a', 'b', 'c', 'd']);
  assert.equal(result.images.reduce((sum, [, bytes]) => sum + bytes.length, 0), DESIGN_IMAGE_LIMIT);
  assert.equal(result.skippedImages, 2);
  assert.equal(result.skippedBytes, IMAGE_LIMIT + 2);
});
