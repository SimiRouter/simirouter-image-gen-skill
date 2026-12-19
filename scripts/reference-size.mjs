const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const exifSignature = Buffer.from('Exif\0\0', 'ascii');

function exifOrientation(data) {
  if (!data.subarray(0, 6).equals(exifSignature)) return;
  const tiff = data.subarray(6);
  if (tiff.length < 8) return;
  const order = tiff.toString('ascii', 0, 2);
  if (order !== 'II' && order !== 'MM') return;
  const short = offset => order === 'II' ? tiff.readUInt16LE(offset) : tiff.readUInt16BE(offset);
  const long = offset => order === 'II' ? tiff.readUInt32LE(offset) : tiff.readUInt32BE(offset);
  if (short(2) !== 42) return;
  const directory = long(4);
  if (directory < 8 || directory + 2 > tiff.length) return;
  const count = short(directory);
  const first = directory + 2;
  if (first + count * 12 > tiff.length) return;
  for (let i = 0; i < count; i++) {
    const entry = first + i * 12;
    if (short(entry) === 0x112 && short(entry + 2) === 3 && long(entry + 4) === 1) {
      const orientation = short(entry + 8);
      if (orientation >= 1 && orientation <= 8) return orientation;
    }
  }
}

function jpegDimensions(bytes) {
  let width;
  let height;
  let orientation;
  let offset = 2;
  let headerComplete = false;
  while (offset < bytes.length && bytes[offset] === 0xff) {
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xd9) {
      headerComplete = true;
      break;
    }
    if (marker === 1) continue;
    if (!marker || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) ||
        offset + 2 > bytes.length) return;
    const length = bytes.readUInt16BE(offset);
    const start = offset + 2;
    const end = offset + length;
    if (length < 2 || end > bytes.length) return;
    if (marker === 0xda) {
      headerComplete = end - start >= 6;
      break;
    }
    if (marker === 0xe1 && orientation === undefined)
      orientation = exifOrientation(bytes.subarray(start, end));
    const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrame) {
      if (end - start < 6 || !bytes[start + 5] || end - start !== 6 + 3 * bytes[start + 5]) return;
      height = bytes.readUInt16BE(start + 1);
      width = bytes.readUInt16BE(start + 3);
    }
    offset = end;
  }
  if (headerComplete && width && height) return orientation >= 5 ? [height, width] : [width, height];
}

function webpDimensions(bytes) {
  if (bytes.length < 20 || bytes.toString('ascii', 8, 12) !== 'WEBP') return;
  const end = bytes.readUInt32LE(4) + 8;
  if (end > bytes.length || end < 20) return;
  for (let offset = 12; offset + 8 <= end;) {
    const chunk = bytes.toString('ascii', offset, offset + 4);
    const length = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    offset = start + length + (length & 1);
    if (offset > end) return;
    if (chunk === 'VP8X' && length === 10)
      return [bytes.readUIntLE(start + 4, 3) + 1, bytes.readUIntLE(start + 7, 3) + 1];
    if (chunk === 'VP8 ' && length >= 10 && !(bytes[start] & 1) &&
        bytes.readUIntBE(start + 3, 3) === 0x9d012a)
      return [bytes.readUInt16LE(start + 6) & 0x3fff, bytes.readUInt16LE(start + 8) & 0x3fff];
    if (chunk === 'VP8L' && length >= 5 && bytes[start] === 0x2f) {
      const header = bytes.readUInt32LE(start + 1);
      if (!(header >>> 29)) return [(header & 0x3fff) + 1, ((header >>> 14) & 0x3fff) + 1];
    }
  }
}

function dimensions(bytes) {
  if (bytes.subarray(0, 8).equals(pngSignature) && bytes.length >= 33 &&
      bytes.readUInt32BE(8) === 13 && bytes.toString('ascii', 12, 16) === 'IHDR')
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpegDimensions(bytes);
  if (bytes.toString('ascii', 0, 4) === 'RIFF') return webpDimensions(bytes);
}

export function referenceRatio(bytes) {
  const size = dimensions(bytes);
  if (!size || !size[0] || !size[1]) return;
  const [width, height] = size;
  let a = width;
  let b = height;
  while (b) [a, b] = [b, a % b];
  return `${width / a}:${height / a}`;
}
