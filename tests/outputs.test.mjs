import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { lstat, mkdtemp, readdir, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { reserveOutputs } from '../scripts/outputs.mjs';

const moduleUrl = new URL('../scripts/outputs.mjs', import.meta.url).href;

async function sandbox(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'simirouter-output-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function child(dir, code, input) {
  return new Promise((resolve, reject) => {
    const processChild = spawn(process.execPath, [
      '--input-type=module', '-e',
      'import { reserveOutputs, saveGenerated } from ' + JSON.stringify(moduleUrl) + ';\n' + code,
    ], { cwd: dir, timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    processChild.stdout.setEncoding('utf8').on('data', text => {
      stdout += text;
      input?.(stdout);
    });
    processChild.stderr.setEncoding('utf8').on('data', text => { stderr += text; });
    processChild.on('error', reject);
    processChild.on('close', (status, signal) => resolve({ status, signal, stdout, stderr }));
  });
}

test('an output reservation held in another process blocks requests until release', async t => {
  const dir = await sandbox(t);
  const output = path.join(dir, 'out.png');
  const quoted = JSON.stringify(output);
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const holder = child(dir, `
    import { access } from 'node:fs/promises';
    import { setTimeout } from 'node:timers/promises';
    const release = await reserveOutputs([${quoted}]);
    try {
      console.log('reserved');
      for (;;) {
        try { await access('finish'); break; }
        catch { await setTimeout(10); }
      }
    } finally { await release(); }
  `, stdout => { if (stdout.includes('reserved')) started(); });
  await Promise.race([ready, holder.then(result => assert.fail(JSON.stringify(result)))]);
  try {
    const contender = await child(dir, `
      const release = await reserveOutputs([${quoted}]);
      console.log('would request');
      await release();
    `);
    assert.equal(contender.status, 1, contender.stderr);
    assert.equal(contender.stdout, '');
    assert.match(contender.stderr, /已有预留/);
  } finally {
    await writeFile(path.join(dir, 'finish'), '');
    const result = await holder;
    assert.equal(result.status, 0, result.stderr);
  }
  assert.deepEqual(await readdir(dir), ['finish']);
  const releaseAgain = await reserveOutputs([output]);
  await releaseAgain();
  await releaseAgain();
  assert.deepEqual(await readdir(dir), ['finish']);
});

test('a pre-existing file and a foreign lock roll back other reservations', async t => {
  const dir = await sandbox(t);
  const first = path.join(dir, 'a.png');
  const second = path.join(dir, 'b.png');
  await writeFile(second, 'existing');
  await assert.rejects(reserveOutputs([first, second]), /已存在/);
  assert.equal(await readFile(second, 'utf8'), 'existing');
  assert.deepEqual(await readdir(dir), ['b.png']);

  const stale = second + '.simirouter-lock';
  await writeFile(stale, 'foreign lock');
  await assert.rejects(reserveOutputs([first, second]), /已有预留/);
  assert.equal(await readFile(stale, 'utf8'), 'foreign lock');
  await assert.rejects(lstat(first + '.simirouter-lock'), { code: 'ENOENT' });
});

test('save failure preserves the intended file and recovers the bytes in history or a temporary directory', async t => {
  const dir = await sandbox(t);
  await writeFile(path.join(dir, 'out.png'), 'existing');
  const save = () => child(dir, "console.log(await saveGenerated('out.png', Buffer.from('original bytes')));");
  const result = await save();
  assert.equal(result.status, 0, result.stderr);
  const recovered = result.stdout.trim();
  assert.match(path.basename(recovered), /^recovered-.*\.png$/);
  assert.equal(path.dirname(recovered), path.join(dir, 'history'));
  assert.equal(await readFile(recovered, 'utf8'), 'original bytes');
  assert.match(result.stderr, /图片已保存/);

  const blocked = await sandbox(t);
  await writeFile(path.join(blocked, 'out.png'), 'existing');
  await writeFile(path.join(blocked, 'history'), 'existing history file');
  const temporaryResult = await child(blocked, "console.log(await saveGenerated('out.png', Buffer.from('original bytes')));");
  assert.equal(temporaryResult.status, 0, temporaryResult.stderr);
  const temporary = temporaryResult.stdout.trim();
  const temporaryDir = path.dirname(temporary);
  assert.equal(path.dirname(temporaryDir), path.resolve(tmpdir()));
  assert.match(path.basename(temporaryDir), /^simirouter-recovery-/);
  t.after(async () => {
    await rm(temporary);
    await rmdir(temporaryDir);
  });
  assert.equal(await readFile(temporary, 'utf8'), 'original bytes');
  assert.equal(await readFile(path.join(blocked, 'out.png'), 'utf8'), 'existing');
  assert.equal(await readFile(path.join(blocked, 'history'), 'utf8'), 'existing history file');
});
