import assert from 'node:assert/strict';
import { test } from 'node:test';
import { referenceRatio } from '../scripts/reference-size.mjs';

function png(width, height) {
  const file = Buffer.alloc(33);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(file);
  file.writeUInt32BE(width, 16);
  file.writeUInt32BE(height, 20);
  return file;
}

function jpegSegment(marker, data) {
  const header = Buffer.from([0xff, marker, 0, 0]);
  header.writeUInt16BE(data.length + 2, 2);
  return Buffer.concat([header, data]);
}

function jpegOrientation(orientation, order) {
  const payload = Buffer.alloc(32);
  payload.write('Exif\0\0' + order, 'ascii');
  const short = order === 'II' ? 'writeUInt16LE' : 'writeUInt16BE';
  const long = order === 'II' ? 'writeUInt32LE' : 'writeUInt32BE';
  payload[short](42, 8);
  payload[long](8, 10);
  payload[short](1, 14);
  payload[short](0x112, 16);
  payload[short](3, 18);
  payload[long](1, 20);
  payload[short](orientation, 24);
  return jpegSegment(0xe1, payload);
}

function jpeg(orientation, order = 'II') {
  // One component in a 900 × 600 progressive frame.
  const frame = Buffer.from([8, 0x02, 0x58, 0x03, 0x84, 1, 1, 0x11, 0]);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    orientation === undefined ? Buffer.alloc(0) : jpegOrientation(orientation, order),
    jpegSegment(0xc2, frame),
    Buffer.from([0xff, 0xd9]),
  ]);
}

function webpChunk(name, payload) {
  const header = Buffer.alloc(8);
  header.write(name, 'ascii');
  header.writeUInt32LE(payload.length, 4);
  return Buffer.concat([header, payload, Buffer.alloc(payload.length & 1)]);
}

function webp(...chunks) {
  const header = Buffer.from('RIFF0000WEBP', 'ascii');
  const bytes = Buffer.concat([header, ...chunks]);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  return bytes;
}

test('PNG IHDR yields a reduced ratio and rejects incomplete dimensions', () => {
  const file = png(600, 900);
  assert.equal(referenceRatio(file), '2:3');
  assert.equal(referenceRatio(file.subarray(0, 32)), undefined);
  assert.equal(referenceRatio(png(0, 900)), undefined);
  assert.equal(referenceRatio(png(701, 907)), '701:907');
});

test('JPEG uses displayed orientation for both EXIF byte orders', () => {
  assert.equal(referenceRatio(jpeg()), '3:2');
  assert.equal(referenceRatio(jpeg(3)), '3:2');
  assert.equal(referenceRatio(jpeg(5)), '2:3');
  assert.equal(referenceRatio(jpeg(6, 'MM')), '2:3');
  assert.equal(referenceRatio(jpeg(8)), '2:3');
  assert.equal(referenceRatio(jpeg(9)), '3:2');
});

test('WebP reads lossy, lossless and extended headers with padded chunks', () => {
  const lossy = Buffer.from([0, 0, 0, 0x9d, 0x01, 0x2a, 6, 0, 9, 0]);
  const lossless = Buffer.alloc(5);
  lossless[0] = 0x2f;
  lossless.writeUInt32LE(5 | (8 << 14), 1);
  const extended = Buffer.alloc(10);
  extended.writeUIntLE(5, 4, 3);
  extended.writeUIntLE(8, 7, 3);
  for (const [name, data] of [['VP8 ', lossy], ['VP8L', lossless], ['VP8X', extended]]) {
    const file = webp(webpChunk('JUNK', Buffer.from([1])), webpChunk(name, data));
    assert.equal(referenceRatio(file), '2:3', name);
    assert.equal(referenceRatio(file.subarray(0, -1)), undefined, name);
  }
});

test('unknown input and incomplete JPEG metadata have no inferred ratio', () => {
  assert.equal(referenceRatio(Buffer.from('unrecognized image')), undefined);
  const file = jpeg(6);
  for (let length = 0; length < file.length; length++)
    assert.equal(referenceRatio(file.subarray(0, length)), undefined, `JPEG prefix of ${length} bytes`);
});
