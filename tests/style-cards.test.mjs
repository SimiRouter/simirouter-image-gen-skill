import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { listStyles } from '../scripts/styles.mjs';
import { renderStyleCard, writeStyleCards } from '../scripts/style-cards.mjs';

test('each preset has a standalone illustration distinct from the other presets', () => {
  const names = Object.keys(listStyles().styles);
  const art = new Set();
  for (const name of names) {
    const svg = renderStyleCard(name);
    assert.match(svg, /^<svg /);
    assert.match(svg, /<\/svg>\s*$/);
    assert.ok(svg.includes('<title id="title">' + name));
    assert.ok(!/href=|<script\b/.test(svg));
    art.add(svg.replaceAll(name, ''));
  }
  assert.equal(art.size, names.length);
  assert.notEqual(renderStyleCard('品牌极简'), renderStyleCard('赛博朋克'));
});

test('writes the built-in style cards and preserves pre-existing files', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'simirouter-style-cards-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const outputs = await writeStyleCards([], dir);
  assert.equal(outputs.length, Object.keys(listStyles().styles).length);
  const inkPath = path.join(dir, '水墨风.svg');
  assert.ok(outputs.includes(inkPath));
  const original = await readFile(inkPath, 'utf8');
  await assert.rejects(() => writeStyleCards(['水墨风'], dir), /已存在/);
  assert.equal(await readFile(inkPath, 'utf8'), original);
});

test('validates all names before writing and keeps cards independent of their selection order', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'simirouter-style-cards-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const output = path.join(dir, 'cards');
  await assert.rejects(() => writeStyleCards(['水墨风', '../不存在'], output), /未知画风/);
  await assert.rejects(() => access(output), { code: 'ENOENT' });
  assert.throws(() => renderStyleCard('constructor'), /未知画风/);
  const paths = await writeStyleCards(['透明水彩', '水墨风', '透明水彩'], output);
  assert.deepEqual(paths, [path.join(output, '透明水彩.svg'), path.join(output, '水墨风.svg')]);
  assert.equal(await readFile(paths[0], 'utf8'), renderStyleCard('透明水彩'));
});
