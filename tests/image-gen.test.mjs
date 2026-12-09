import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../scripts/image-gen.mjs', import.meta.url));
const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j0Z0AAAAASUVORK5CYII=';
function fixture(t, mock) {
  const dir = realpathSync(
    mkdtempSync(path.join(tmpdir(), 'simirouter-image-'))
  );
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const preload = path.join(dir, 'mock.mjs');
  writeFileSync(
    preload,
    'import assert from "node:assert/strict";\nglobalThis.fetch = async (url, init) => {\n' +
      mock +
      '\n};\n'
  );
  const run = (args, key = 'offline-test-key') =>
    spawnSync(process.execPath, ['--import', preload, cli, ...args], {
      cwd: dir,
      encoding: 'utf8',
      env: { HOME: dir, USERPROFILE: dir, IMAGE_GEN_API_KEY: key },
    });
  return { dir, run };
}

test('offline installation check, missing key and placeholder', (t) => {
  const { run } = fixture(t, 'process.abort()');
  assert.equal(run(['--check']).status, 0);
  for (const key of ['', 'sk-XXXXX']) {
    const res = run(['--check'], key);
    assert.equal(res.status, 1);
    assert.doesNotMatch(res.stderr, /sk-XXXXX/);
  }
});

test('generation uses the fixed gateway and saves without overwriting', (t) => {
  const { dir, run } = fixture(
    t,
    `
    assert.equal(url, 'https://api.dwchainless.com/v1/images/generations');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.Authorization, 'Bearer offline-test-key');
    assert.deepEqual(JSON.parse(init.body), {model:'gpt-image-2.6-sunburst', prompt:'poster', size:'1024x1024', n:1, output_format:'png', response_format:'b64_json'});
    return Response.json({data:[{b64_json:'${png}'}]});`
  );
  const args = ['--prompt', 'poster', '--out', 'poster.png'];
  const res = run(args);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).path, path.join(dir, 'poster.png'));
  assert.equal(run(args).status, 1);
  assert.equal(
    readFileSync(path.join(dir, 'poster.png')).toString('base64'),
    png
  );
});

test('editing uses ordered local and HTTPS references for variations and explicit instructions', (t) => {
  const { dir, run } = fixture(
    t,
    `
    assert.equal(url,'https://api.dwchainless.com/v1/images/edits');
    const body = JSON.parse(init.body);
    assert.ok(body.prompt);
    assert.equal(body.model, 'gpt-image-2');
    assert.deepEqual(body.images,[{image_url:'data:image/png;base64,${png}'},{image_url:'https://example.com/ref.png'}]);
    return Response.json({data:[{url:'https://example.com/result.png'}]});`
  );
  writeFileSync(path.join(dir, 'ref.png'), Buffer.from(png, 'base64'));
  const args = [
    '--image',
    'ref.png',
    '--image',
    'https://example.com/ref.png',
    '--model',
    'gpt-image-2',
  ];
  for (const instructions of [[], ['--prompt', 'change background']]) {
    const res = run([...args, ...instructions]);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(JSON.parse(res.stdout).url, 'https://example.com/result.png');
  }
});

test('default URL path returns the first response without fetching the image', (t) => {
  const {run} = fixture(t, `
    assert.equal(url, 'https://api.dwchainless.com/v1/images/generations');
    assert.equal(JSON.parse(init.body).response_format, 'url');
    return Response.json({data:[{url:'https://example.com/result.png'}]});`);
  const res = run(['--prompt', 'poster']);
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout), {url:'https://example.com/result.png'});
  assert.match(res.stderr, /API .* 秒，本地处理 .* 秒/);
});

test('network failures report elapsed wait without leaking the key', (t) => {
  const {run} = fixture(t, "throw new TypeError('network error');");
  const res = run(['--prompt', 'poster']);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /请求失败，等待/);
  assert.doesNotMatch(res.stderr, /offline-test-key/);
});

test('error and malformed result leave no image or sensitive output', (t) => {
  for (const mock of [
    "return new Response('offline-test-key', {status:401});",
    "return Response.json({data:[{b64_json:'bad'}]});",
  ]) {
    const { dir, run } = fixture(t, mock);
    const res = run(['--prompt', 'poster', '--out', 'bad.png']);
    assert.equal(res.status, 1);
    assert.doesNotMatch(res.stdout + res.stderr, /offline-test-key/);
    assert.equal(existsSync(path.join(dir, 'bad.png')), false);
  }
});

for (const spec of [
  {
    name: 'explicit pixels and quality',
    args: ['--size', '3840x2160', '--quality', 'high'],
    fields: { size: '3840x2160', quality: 'high' },
    result: {
      data: [
        { width: 3840, height: 2160, url: 'https://example.com/photo.png' },
      ],
    },
    size: '3840x2160',
  },
  {
    name: 'aspect ratio and resolution tier',
    args: ['--size', '3:4', '--resolution', '4k'],
    fields: { size: '3:4', resolution: '4k' },
    result: {
      size: '1536x2048',
      data: [{ url: 'https://example.com/poster.png' }],
    },
    size: '1536x2048',
  },
]) {
  test(spec.name + ' requests a URL and reports gateway output size', (t) => {
    const { run } = fixture(
      t,
      `
      assert.equal(url, 'https://api.dwchainless.com/v1/images/generations');
      assert.deepEqual(JSON.parse(init.body), ${JSON.stringify({
        model: 'gpt-image-2.6-sunburst',
        prompt: 'poster',
        n: 1,
        output_format: 'png',
        ...spec.fields,
        response_format: 'url',
      })});
      return Response.json(${JSON.stringify(spec.result)});`
    );
    const res = run([
      '--prompt',
      'poster',
      ...spec.args,
      '--response-format',
      'url',
    ]);
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(JSON.parse(res.stdout), {
      url: spec.result.data[0].url,
      size: spec.size,
    });
  });
}

test('rejects conflicting or unknown options before any request', (t) => {
  const { run } = fixture(t, 'process.abort()');
  for (const args of [
    ['--size', '3840x2160', '--resolution', '4k'],
    ['--resolution', '4k'],
    ['--size', '3:4', '--resolution', '8k'],
    ['--size', '4k'],
    ['--response-format', 'png'],
    ['--quality', 'fake'],
  ]) {
    const res = run(['--prompt', 'test', ...args]);
    assert.equal(res.status, 1, String(args));
  }
});

test('confirmed Codex key wins over the environment until it changes', (t) => {
  const {dir, run} = fixture(t, `
    const { prompt } = JSON.parse(init.body);
    const expected = prompt === 'fallback' ? 'offline-test-key' : 'fixture-router-key';
    assert.equal(init.headers.Authorization, 'Bearer ' + expected);
    return Response.json({data:[{url:'https://example.com/result.png'}]});`);
  const folder = path.join(dir, '.codex');
  mkdirSync(folder);
  const auth = path.join(folder, 'auth.json');
  const writeKey = (key) => writeFileSync(auth, JSON.stringify({OPENAI_API_KEY:key}));
  writeKey('fixture-router-key');
  assert.equal(run(['--prompt','fallback']).status, 0);
  assert.equal(run(['--check'], '').status, 1);
  assert.equal(run(['--confirm-codex-key'], '').status, 0);
  const first = run(['--prompt','codex']);
  assert.equal(first.status, 0, first.stderr);
  assert.doesNotMatch(first.stdout + first.stderr, /fixture-router-key/);
  assert.equal(run(['--check'], '').status, 0);
  writeFileSync(auth, JSON.stringify({auth_mode:'chatgpt', OPENAI_API_KEY:'private-fixture'}));
  assert.equal(run(['--prompt','fallback']).status, 0);
  writeKey('fixture-key-for-another-provider');
  assert.equal(run(['--prompt','fallback']).status, 0);
  assert.equal(run(['--check'], '').status, 1);
});

test('OAuth sessions, empty fields, placeholders and malformed JSON use the environment', (t) => {
  const {dir, run} = fixture(t, `
    assert.equal(init.headers.Authorization, 'Bearer offline-test-key');
    return Response.json({data:[{url:'https://example.com/result.png'}]});`);
  const folder = path.join(dir, '.codex');
  mkdirSync(folder);
  const auth = path.join(folder, 'auth.json');
  for (const config of [
    {tokens:{access_token:'private-fixture'}}, {OPENAI_API_KEY:null}, {OPENAI_API_KEY:' '},
    {OPENAI_API_KEY:'sk-XXXXX'}, {OPENAI_API_KEY:42}, {OPENAI_API_KEY:'x\ny'},
    {auth_mode:'chatgpt', OPENAI_API_KEY:'private-fixture'},
    'malformed',
  ]) {
    writeFileSync(auth, config === 'malformed' ? '{"private-fixture":' : JSON.stringify(config));
    assert.equal(run(['--confirm-codex-key']).status, 1);
    const req = run(['--prompt','fallback']);
    assert.equal(req.status, 0, req.stderr);
    assert.doesNotMatch(req.stdout + req.stderr, /private-fixture/);
  }
});

test('offline check reports Codex key source without showing the key', (t) => {
  const {dir, run} = fixture(t, 'process.abort()');
  const folder = path.join(dir, '.codex');
  mkdirSync(folder);
  writeFileSync(path.join(folder, 'auth.json'), JSON.stringify({OPENAI_API_KEY:'fixture-router-key'}));
  assert.equal(run(['--confirm-codex-key'], '').status, 0);
  const res = run(['--check'], '');
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /Codex auth\.json/);
  assert.doesNotMatch(res.stdout + res.stderr, /fixture-router-key/);
});

test('CODEX_HOME selects a non-default Codex config directory', (t) => {
  const {dir, run} = fixture(t, `
    assert.equal(init.headers.Authorization, 'Bearer fixture-router-key');
    return Response.json({data:[{url:'https://example.com/result.png'}]});`);
  const customHome = path.join(dir, 'custom-codex-home');
  mkdirSync(customHome);
  writeFileSync(path.join(customHome, 'auth.json'), JSON.stringify({OPENAI_API_KEY:'fixture-router-key'}));
  const invoke = (...args) => spawnSync(process.execPath, ['--import', path.join(dir, 'mock.mjs'), cli, ...args], {
    cwd: dir, encoding: 'utf8', env: {HOME:dir, USERPROFILE:dir, CODEX_HOME:customHome, IMAGE_GEN_API_KEY:'offline-test-key'},
  });
  assert.equal(invoke('--confirm-codex-key').status, 0);
  const res = invoke('--prompt', 'codex');
  assert.equal(res.status, 0, res.stderr);
});
