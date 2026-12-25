import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { drift, hall, phone } from '../scripts/sample-pictures.ts';
import { imageSize } from '../src/core/image-size.ts';

const jpeg = (orientation: number): Buffer => Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 34]), Buffer.from('Exif\0\0MM'), Buffer.from([0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]),
  Buffer.from([0xff, 0xc0, 0, 17, 8, 0x01, 0x2c, 0x02, 0x58, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]),
]);

test('reads the size of a picture from its first bytes', async (t) => {
  const folder = await fsp.mkdtemp(path.join(os.tmpdir(), 'sienna-size-'));
  t.after(() => fsp.rm(folder, { recursive: true, force: true }));
  const sizeOf = async (content: string | Buffer): Promise<[number, number] | null> => {
    const file = path.join(folder, 'picture');
    await fsp.writeFile(file, content);
    const size = await imageSize(file);
    return size && [size.width, size.height];
  };
  assert.deepEqual(await sizeOf(drift(320, 200)), [320, 200]);
  assert.deepEqual([await sizeOf(phone), await sizeOf(hall)], [[390, 844], [1600, 640]]);
  assert.deepEqual(await sizeOf('<?xml version="1.0"?>\n<svg width="24px" height="16">'), [24, 16]);
  assert.deepEqual([await sizeOf(jpeg(1)), await sizeOf(jpeg(6))], [[600, 300], [300, 600]], 'a photo held upright');
  assert.deepEqual(await sizeOf(Buffer.concat([Buffer.from('GIF89a'), Buffer.from([10, 0, 5, 0, 0, 0])])), [10, 5]);
  assert.deepEqual(await sizeOf(Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8X\0\0\0\0\0\0\0\0'), Buffer.from([0x7f, 2, 0, 0xdf, 1, 0])])), [640, 480]);
  assert.deepEqual([await sizeOf(''), await sizeOf('not a picture at all'), await sizeOf(Buffer.from([0xff, 0xd8, 0xff]))], [null, null, null]);
  assert.equal(await imageSize(path.join(folder, 'missing.png')), null);
});
