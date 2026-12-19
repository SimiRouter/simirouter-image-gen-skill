import { randomInt } from 'node:crypto';
import { open, unlink } from 'node:fs/promises';
import path from 'node:path';
import { PNG } from './vendor/pngjs.cjs';

export const maxPngPixels = 24_000_000;
export const maxPngBytes = 64 * 1024 * 1024;
export const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');

export function historyPath(prefix, extension = '') {
  return path.resolve('history', prefix + '-' + Date.now() + String(randomInt(1_000_000)).padStart(6, '0') + extension);
}

export function decodePng(bytes) {
  if (bytes.length < 45 || bytes.length > maxPngBytes ||
      !bytes.subarray(0, 8).equals(pngSignature) ||
      bytes.toString('ascii', 12, 16) !== 'IHDR' ||
      bytes.toString('ascii', bytes.length - 8, bytes.length - 4) !== 'IEND')
    throw new Error('需要完整的 PNG 图片，最大 64 MB。');
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (!width || !height || width * height > maxPngPixels)
    throw new Error('PNG 尺寸无效或超过 2400 万像素。');
  try {
    return PNG.sync.read(bytes);
  } catch {
    throw new Error('PNG 图片无法解码，请检查图片文件。');
  }
}

export async function savePng(output, bytes) {
  const file = await open(output, 'wx', 0o600);
  try {
    try {
      await file.writeFile(bytes);
    } finally {
      await file.close();
    }
  } catch (error) {
    await unlink(output);
    throw error;
  }
}
