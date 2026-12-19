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
import { fileURLToPath, pathToFileURL } from 'node:url';

const cli = fileURLToPath(new URL('../scripts/image-gen.mjs', import.meta.url));
const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4AWP4DwQACfsD/c8LaHIAAAAASUVORK5CYII=';
const cdnMock = `
  if (String(url).startsWith('https://example.com/')) {
    assert.equal(init.method ?? 'GET', 'GET');
    assert.ok(!new Headers(init.headers).has('authorization'));
    return new Response(Buffer.from('${png}', 'base64'));
  }
`;
function fixture(t, mock, cdn = cdnMock) {
  const dir = realpathSync(
    mkdtempSync(path.join(tmpdir(), 'simirouter-image-'))
  );
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const preload = path.join(dir, 'mock.mjs');
  writeFileSync(
    preload,
    'import assert from "node:assert/strict";\nglobalThis.fetch = async (url, init) => {\n' +
      cdn + mock +
      '\n};\n'
  );
  const run = (args, key = 'offline-test-key', codexHome) =>
    spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, cli, ...args], {
      cwd: dir,
      encoding: 'utf8',
      env: { HOME: dir, USERPROFILE: dir, CODEX_HOME: codexHome, IMAGE_GEN_API_KEY: key, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR },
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
    assert.deepEqual(JSON.parse(init.body), {model:'gpt-image-2.6-sunburst', prompt:'poster', size:'1024x1024', n:1, output_format:'png', response_format:'url', quality:'high'});
    return Response.json({data:[{b64_json:'${png}'}]});`
  );
  const args = ['--prompt', 'poster', '--out', 'poster.png'];
  const res = run(args);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).path, path.join(dir, 'poster.png'));
  assert.equal(existsSync(path.join(dir, 'history')), false);
  assert.equal(run(args).status, 1);
  assert.equal(
    readFileSync(path.join(dir, 'poster.png')).toString('base64'),
    png
  );
});

test('a blocked history directory stops generation before the billed request', (t) => {
  const { dir, run } = fixture(t, "throw new Error('unexpected request');");
  const blocked = path.join(dir, 'history');
  writeFileSync(blocked, 'existing file');
  const res = run(['--prompt', 'poster']);
  assert.equal(res.status, 1, res.stderr);
  assert.doesNotMatch(res.stderr, /开始请求|unexpected request/);
  assert.equal(readFileSync(blocked, 'utf8'), 'existing file');
});

test('editing uses ordered local and HTTPS references for variations and explicit instructions', (t) => {
  const { dir, run } = fixture(
    t,
    `
    assert.equal(url,'https://api.dwchainless.com/v1/images/edits');
    const body = JSON.parse(init.body);
    assert.ok(body.prompt);
    assert.equal(body.model, 'gpt-image-2');
    assert.equal(body.quality, 'high');
    assert.equal(body.response_format, 'url');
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
    const result = JSON.parse(res.stdout);
    assert.equal(result.url, 'https://example.com/result.png');
    assert.equal(path.dirname(result.path), path.join(dir, 'history'));
    assert.equal(readFileSync(result.path).toString('base64'), png);
  }
});

test('default URL is downloaded without credentials and preferred to inline data', (t) => {
  const {dir, run} = fixture(t, `
    assert.equal(url, 'https://api.dwchainless.com/v1/images/generations');
    assert.equal(JSON.parse(init.body).response_format, 'url');
    return Response.json({data:[{url:'https://example.com/result.png', b64_json:'invalid', width:99,height:99}]});`);
  const res = run(['--prompt', 'poster']);
  assert.equal(res.status, 0, res.stderr);
  const result = JSON.parse(res.stdout);
  assert.equal(result.url, 'https://example.com/result.png');
  assert.equal(result.size, '1x1');
  assert.equal(path.dirname(result.path), path.join(dir, 'history'));
  assert.match(path.basename(result.path), /^generated-image-\d+\.png$/);
  assert.equal(readFileSync(result.path).toString('base64'), png);
  assert.match(res.stderr, /API .* 秒，下载 .* 秒，本地处理 .* 秒/);
});

test('an explicit Base64 request uses inline data when both formats are returned', (t) => {
  const { dir, run } = fixture(t, `
    assert.equal(JSON.parse(init.body).response_format, 'b64_json');
    return Response.json({data:[{url:'https://example.com/result.png',b64_json:'${png}'}]});
  `, "if (String(url).startsWith('https://example.com/')) process.abort();");
  const res = run(['--prompt', 'poster', '--response-format', 'b64_json']);
  assert.equal(res.status, 0, res.stderr);
  const result = JSON.parse(res.stdout);
  assert.equal(path.dirname(result.path), path.join(dir, 'history'));
  assert.equal(readFileSync(result.path).toString('base64'), png);
});

test('CDN failures recover from the same response or return the URL without retrying generation', (t) => {
  for (const hasInlineData of [true, false]) {
    const url = 'https://example.com/result.png';
    const { dir, run } = fixture(t, `
      if (globalThis.generated) process.abort();
      globalThis.generated = true;
      return Response.json({data:[{url:'${url}',b64_json:${JSON.stringify(hasInlineData ? png : null)}}]});
    `, `
      if (String(url) === '${url}') {
        globalThis.downloaded = (globalThis.downloaded ?? 0) + 1;
        if (globalThis.downloaded > ${hasInlineData ? 1 : 2}) process.abort();
        assert.ok(!new Headers(init.headers).has('authorization'));
        return new Response('CDN failure', {status: 503});
      }
    `);
    const res = run(['--prompt', 'poster', '--out', 'poster.png']);
    const output = path.join(dir, 'poster.png');
    assert.equal(res.status, hasInlineData ? 0 : 1, res.stderr);
    assert.equal(existsSync(output), hasInlineData);
    if (hasInlineData) assert.equal(readFileSync(output).toString('base64'), png);
    else assert.deepEqual(JSON.parse(res.stdout), { url, incomplete: true });
  }
});

test('CDN redirects only follow HTTPS and never save an HTML error page as PNG', (t) => {
  const { dir, run } = fixture(t, `
    const name = JSON.parse(init.body).prompt;
    return Response.json({data:[{url:'https://example.com/' + name}]});
  `, `
    if (init.method === 'GET') {
      assert.ok(!new Headers(init.headers).has('authorization'));
      if (url === 'https://example.com/file') return new Response(Buffer.from('${png}', 'base64'));
      if (url === 'https://example.com/html') return new Response('<html>expired</html>');
      if (String(url).startsWith('http:')) process.abort();
      const location = url.endsWith('/http') ? 'http://example.com/file' : '/file';
      return new Response(null, { status: 302, headers: { location } });
    }
  `);
  for (const name of ['https', 'http', 'html']) {
    const res = run(['--prompt', name, '--out', name + '.png']);
    assert.equal(res.status, name === 'https' ? 0 : 1, res.stderr);
    assert.equal(JSON.parse(res.stdout).url, 'https://example.com/' + name);
    assert.equal(existsSync(path.join(dir, name + '.png')), name === 'https');
  }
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
    args: ['--size', '3840x2160', '--quality', 'medium'],
    fields: { size: '3840x2160', quality: 'medium' },
    result: {
      data: [
        { width: 3840, height: 2160, url: 'https://example.com/photo.png' },
      ],
    },
  },
  {
    name: 'aspect ratio and resolution tier',
    args: ['--size', '3:4', '--resolution', '4k'],
    fields: { size: '3:4', resolution: '4k' },
    result: {
      size: '1536x2048',
      data: [{ url: 'https://example.com/poster.png' }],
    },
  },
]) {
  test(spec.name + ' requests a URL and reports the local PNG dimensions', (t) => {
    const { run } = fixture(
      t,
      `
      assert.equal(url, 'https://api.dwchainless.com/v1/images/generations');
      assert.deepEqual(JSON.parse(init.body), ${JSON.stringify({
        model: 'gpt-image-2.6-sunburst',
        prompt: 'poster',
        n: 1,
        output_format: 'png',
        quality: 'high',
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
    const output = JSON.parse(res.stdout);
    assert.equal(output.url, spec.result.data[0].url);
    assert.equal(output.size, '1x1');
    assert.equal(readFileSync(output.path).toString('base64'), png);
  });
}

test('normalizes pixel separators and sends no resolution for pixels or auto', (t) => {
  const { run } = fixture(t, `
    const body = JSON.parse(init.body);
    assert.equal(body.size, body.prompt);
    assert.ok(!('resolution' in body));
    return Response.json({data:[{url:'https://example.com/result.png'}]});`);
  for (const size of ['1536x2048', '1536*2048', '1536 × 2048', '1536X2048', 'auto']) {
    const expected = size === 'auto' ? 'auto' : '1536x2048';
    const res = run(['--prompt', expected, '--size', size]);
    assert.equal(res.status, 0, res.stderr);
  }
});

test('style and font guide ordinary images and edits via the prompt only', (t) => {
  const { run } = fixture(t, `
    const body = JSON.parse(init.body);
    assert.match(body.prompt, /老北京街巷/);
    assert.match(body.prompt, /灰砖/);
    assert.match(body.prompt, /修长/);
    assert.equal(body.style, undefined);
    assert.equal(body.font, undefined);
    return Response.json({data:[{b64_json:'${png}'}]});
  `);
  for (const inputs of [[], ['--image', 'https://example.com/ref.png']]) {
    const res = run(['--prompt', '画一张题为「槐花开了」的海报', '--style', '京范儿', '--font', '杂志标题', ...inputs]);
    assert.equal(res.status, 0, res.stderr);
  }
});

test('style list works offline without any key and presets support free text', async (t) => {
  const { run } = fixture(t, 'process.abort()');
  const res = run(['--list-styles'], '');
  assert.equal(res.status, 0, res.stderr);
  const { styles, fonts, groups } = JSON.parse(res.stdout);
  const { visualStyle, typography } = await import('../scripts/styles.mjs');
  for (const name of ['京范儿', '京野范儿', '文艺范儿', '水墨风', '简笔画'])
    assert.ok(styles[name], name);
  const styleNames = Object.keys(styles);
  assert.ok(styleNames.length >= 30);
  assert.ok(groups && typeof groups === 'object' && !Array.isArray(groups));
  const groupedNames = Object.values(groups).flatMap(names => {
    assert.ok(Array.isArray(names));
    return names;
  });
  assert.equal(new Set(groupedNames).size, groupedNames.length);
  assert.deepEqual(new Set(groupedNames), new Set(styleNames));
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  for (const [name, description] of Object.entries(styles)) {
    assert.ok(description?.trim(), name);
    assert.ok(visualStyle(name).includes(description), name);
    assert.ok(readme.includes(name), `README.md is missing ${name}`);
  }
  for (const [name, description] of Object.entries(fonts))
    assert.equal(typography(name), description);
  assert.equal(visualStyle('赛博朋克风'), visualStyle('赛博朋克'));
  assert.equal(visualStyle('胶片风'), visualStyle('复古胶片'));
  assert.match(visualStyle('京野范儿 + 水墨风 + 少量朱红'), /燕山.*宣纸.*少量朱红/);
  assert.match(visualStyle('胶片+水彩'), /复古胶片.*透明水彩/);
  assert.equal(visualStyle('蓝晒+丝网印刷'), '蓝晒+丝网印刷');
  assert.equal(typography('略带倾斜的铅笔字'), '略带倾斜的铅笔字');
});

test('ratio and tier defaults apply to generation and editing', (t) => {
  const { run } = fixture(t, `
    const { prompt, size, resolution } = JSON.parse(init.body);
    assert.equal(size + '/' + resolution, prompt.split('\\n')[0]);
    return Response.json({data:[{url:'https://example.com/result.png'}]});`);
  for (const [expected, ...args] of [
    ['4:3/2k', '--size', '4:3', '--resolution', '2K'],
    ['9:16/1k', '--size', '9 ： 16', '--resolution', '1K'],
    ['1.414:1/1k', '--size', '1.414:1'],
    ['1:1/4k', '--resolution', '4k'],
    ['16:9/4k', '--image', 'https://example.com/ref.png', '--size', '16:9', '--resolution', '4K'],
  ]) {
    const res = run(['--prompt', expected, ...args]);
    assert.equal(res.status, 0, res.stderr);
  }
});

test('rejects conflicting or unknown options before any request', (t) => {
  const { run } = fixture(t, 'process.abort()');
  for (const args of [
    ['--size', '3840x2160', '--resolution', '4k'],
    ['--size', 'auto', '--resolution', '4k'],
    ['--size', '0*1536'],
    ['--size', '1 5x2048'],
    ['--size', '3:4', '--resolution', '8k'],
    ['--size', '4k'],
    ['--response-format', 'png'],
    ['--quality', 'fake'],
  ]) {
    const res = run(['--prompt', 'test', ...args]);
    assert.equal(res.status, 1, String(args));
  }
});

test('active SimiRouter provider uses its token, then API-key auth, then the environment', (t) => {
  const { dir, run } = fixture(t, `
    const expected = JSON.parse(init.body).prompt;
    assert.equal(init.headers.Authorization, 'Bearer ' + expected + '-fixture');
    assert.equal(url, 'https://api.dwchainless.com/v1/images/generations');
    return Response.json({data:[{url:'https://example.com/result.png'}]});`);
  const folder = path.join(dir, '.codex');
  mkdirSync(folder);
  const auth = path.join(folder, 'auth.json');
  const config = path.join(folder, 'config.toml');
  const router = `model_provider = "work"
[model_providers.other]
base_url = "https://api.dwchainless.com/v1"
experimental_bearer_token = "inactive-fixture"
[model_providers.work]
base_url = 'https://api.dwchainless.com/v1/' # primary
`;
  const check = (source, expected, env = '') => {
    const res = run(['--check'], env);
    assert.equal(res.status, 0, res.stderr);
    assert.ok(res.stdout.includes(source));
    assert.doesNotMatch(res.stdout + res.stderr, /-fixture/);
    const request = run(['--prompt', expected], env);
    assert.equal(request.status, 0, request.stderr);
  };
  writeFileSync(auth, JSON.stringify({ OPENAI_API_KEY: 'auth-fixture' }));
  writeFileSync(config, router + 'experimental_bearer_token = "inline-fixture"');
  check('config.toml', 'inline');
  writeFileSync(config, router);
  check('auth.json', 'auth');
  writeFileSync(auth, JSON.stringify({ auth_mode: 'chatgpt', OPENAI_API_KEY: 'stale-fixture' }));
  check('IMAGE_GEN_API_KEY', 'env', 'env-fixture');
  assert.equal(run(['--check'], '').status, 1);
  assert.equal(existsSync(path.join(dir, '.simirouter-image-gen')), false);
});

test('honors profile selection and ignores unrelated, deceptive or malformed configs', (t) => {
  const { dir, run } = fixture(t, 'process.abort()');
  const folder = path.join(dir, '.codex');
  mkdirSync(folder);
  writeFileSync(path.join(folder, 'auth.json'), JSON.stringify({ OPENAI_API_KEY: 'private-fixture' }));
  const profile = `model_provider = 'other'
profile = 'work'
[profiles.work]
model_provider = 'images'
[model_providers.other]
base_url = 'https://example.com'
[model_providers.images]
experimental_bearer_token = 'secret-fixture'
base_url = 'https://api.dwchainless.com'`;
  const config = path.join(folder, 'config.toml');
  writeFileSync(config, profile);
  assert.match(run(['--check'], '').stdout, /config\.toml/);
  for (const raw of [
    profile.replace("profile = 'work'", ''),
    profile.replace('https://api.', 'http://api.'),
    profile.replace('dwchainless.com', 'dwchainless.com.example.com'),
    profile.replace('dwchainless.com', 'dwchainless.com@example.com'),
    profile + "\ninvalid = 'secret-fixture",
  ]) {
    writeFileSync(config, raw);
    const res = run(['--check']);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /IMAGE_GEN_API_KEY/);
    assert.doesNotMatch(res.stdout + res.stderr, /-fixture/);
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
  writeFileSync(path.join(customHome, 'config.toml'), `model_provider='images'
[model_providers.images]
base_url='https://api.dwchainless.com/v1'`);
  const res = run(['--prompt', 'codex'], '', customHome);
  assert.equal(res.status, 0, res.stderr);
});

test('custom dimensions honor the local decoder limit before billing', t => {
  const { run } = fixture(t, "return Response.json({data:[{b64_json:'" + png + "'}]});");
  const large = run(['--prompt', 'test', '--size', '6400×4000']);
  assert.equal(large.status, 1);
  assert.match(large.stderr, /2400 万像素/);
  assert.doesNotMatch(large.stderr, /开始请求/);
  assert.equal(run(['--prompt', 'test', '--size', '6000x4000']).status, 0);
});

test('edits use the first local canvas ratio unless a size was specified', t => {
  const { dir, run } = fixture(t, `
    const body = JSON.parse(init.body);
    assert.equal(body.size + '/' + (body.resolution ?? '-'), body.prompt.split('\\n')[0]);
    return Response.json({ data: [{ b64_json: '${png}' }] });
  `);
  const bytes = Buffer.from(png, 'base64');
  bytes.writeUInt32BE(600, 16);
  bytes.writeUInt32BE(900, 20);
  writeFileSync(path.join(dir, 'canvas.png'), bytes);
  for (const [expect, ...extra] of [
    ['2:3/1k'], ['2:3/2k', '--resolution', '2k', '--image', 'https://example.com/other.png'],
    ['auto/-', '--size', 'auto'], ['16:9/1k', '--size', '16:9'], ['600x900/-', '--size', '600x900'],
  ]) {
    const res = run(['--image', 'canvas.png', '--prompt', expect, ...extra]);
    assert.equal(res.status, 0, res.stderr);
  }
});

test('an active output reservation prevents the POST and no stale lock remains after failure', t => {
  const {dir, run} = fixture(t, "return new Response('busy', {status:503});");
  mkdirSync(path.join(dir,'held.png.simirouter-lock'));
  const res = run(['--prompt','test','--out','held.png']);
  assert.equal(res.status,1);
  assert.match(res.stderr,/已有预留/);
  assert.doesNotMatch(res.stderr,/开始请求/);
  const failed = run(['--prompt','test','--out','new.png']);
  assert.equal(failed.status,1);
  assert.match(failed.stderr,/HTTP 503/);
  assert.equal(existsSync(path.join(dir,'new.png.simirouter-lock')),false);
});

test('download-only handles transient GET errors offline from API credentials and rejects mixed tasks', t => {
  const { dir, run } = fixture(t, `
    assert.equal(init.method, 'GET');
    assert.equal(url, 'https://example.com/paid.png');
    assert.ok(!new Headers(init.headers).has('authorization'));
    if (!globalThis.attempted) {
      globalThis.attempted = true;
      return new Response('busy', {status:503});
    }
    return new Response(Buffer.from('${png}', 'base64'));
  `, '');
  const args = ['--download-only','https://example.com/paid.png','--out','saved.png'];
  assert.equal(run([...args, '--prompt', 'oops'], '').status, 1);
  const res = run(args, '');
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stderr, /仅重试一次原图下载/);
  assert.equal(JSON.parse(res.stdout).path, path.join(dir, 'saved.png'));
  assert.equal(readFileSync(path.join(dir, 'saved.png')).toString('base64'), png);
});

test('explicit key sources are strict and a changed authorized auth key is not reused', t => {
  const { dir, run } = fixture(t, `
    assert.equal(init.headers.Authorization,'Bearer offline-test-key');
    return Response.json({data:[{b64_json:'${png}'}]});
  `);
  const folder = path.join(dir, '.codex');
  mkdirSync(folder);
  const config = path.join(folder, 'config.toml');
  const auth = path.join(folder, 'auth.json');
  writeFileSync(auth, JSON.stringify({OPENAI_API_KEY:'one-fixture'}));
  assert.equal(run(['--confirm-codex-key']).status, 0);
  const router = "model_provider='work'\n[model_providers.work]\nbase_url='https://api.dwchainless.com/v1'\n";
  writeFileSync(config, router + "experimental_bearer_token='provider-fixture'");
  assert.equal(run(['--key-source','env','--prompt','image']).status, 0);
  assert.equal(run(['--key-source','env','--check'], '').status, 1);
  assert.match(run(['--key-source','codex','--check']).stdout, /config.toml/);
  writeFileSync(config,router);
  writeFileSync(auth, JSON.stringify({OPENAI_API_KEY:'two-fixture'}));
  assert.match(run(['--check']).stdout,/IMAGE_GEN_API_KEY/);
  assert.equal(run(['--key-source','codex','--check']).status,1);
  assert.equal(run(['--key-source','bad','--check']).status,1);
});

test('gateway errors distinguish permissions and throttling without retrying or echoing arbitrary data', t => {
  const { run } = fixture(t,`
    if (globalThis.attempted) process.abort();
    globalThis.attempted = true;
    const status = Number(JSON.parse(init.body).prompt);
    return new Response('private payload', {status, headers:{
      'Retry-After':'90','x-request-id': status === 403 ? 'offline-test-key' : 'req-42'}});
  `);
  for (const [status, reason] of [[400,/参数/],[401,/凭据未通过/],[403,/模型权限/],[429,/请求受限/],[503,/上游服务/]]) {
    const r = run(['--prompt',String(status)]);
    assert.equal(r.status,1);
    assert.match(r.stderr,reason);
    assert.match(r.stderr,/90 秒/);
    if (status !== 403) assert.match(r.stderr,/req-42/);
    assert.doesNotMatch(r.stderr,/private payload|offline-test-key/);
  }
});

test('dry-run previews final parameters without credentials, API, input data or writes', t => {
  const {dir,run} = fixture(t, 'process.abort()', '');
  const res = run(['--dry-run','--style','水彩','--prompt','春茶','--image','https://example.com/?signed=test'], '');
  assert.equal(res.status,0,res.stderr);
  const plan = JSON.parse(res.stdout);
  assert.equal(plan.sentRequests,0);
  assert.equal(plan.expectedRequests,1);
  assert.match(plan.requests[0].prompt,/透明水彩/);
  assert.equal(plan.requests[0].endpoint,'edits');
  assert.doesNotMatch(res.stdout,/signed=test/);
  assert.equal(existsSync(path.join(dir,'history')),false);
  assert.equal(run(['--dry-run','--download-only','https://example.com/'], '').status,1);
  assert.equal(run(['--dry-run','--confirm-codex-key'], '').status,1);
});

test('prompt modes preserve literal copy or add only the intended creative and edit constraints', t => {
  const {run} = fixture(t, 'process.abort()');
  const original = '  exact 「春茶」\ntext  ';
  const preview = (...args) => run(['--dry-run','--prompt',original,'--image','https://example.com/source', ...args], '');
  const prompt = res => JSON.parse(res.stdout).requests[0].prompt;
  assert.equal(prompt(preview('--prompt-mode','original')),original);
  assert.match(prompt(preview()), /保留未要求改变/);
  assert.match(prompt(preview('--prompt-mode','creative')), /独特的视觉构思/);
  assert.equal(preview('--prompt-mode','original','--font','行书').status,1);
  assert.equal(preview('--prompt-mode','unknown').status,1);
});

test('reference roles respect image order and the extra series reference on the second panel', t => {
  const {run} = fixture(t,'process.abort()');
  const args = ['--dry-run','--prompt','人物','--image','https://example.com/a','--image','https://example.com/b',
    '--image-role','人物身份','--image-role','服装材质'];
  const normal = JSON.parse(run(args,'').stdout).requests;
  assert.match(normal[0].prompt,/参考图 1：人物身份\n参考图 2：服装材质/);
  const covers = JSON.parse(run([...args,'--size','wechat'],'').stdout).requests;
  assert.match(covers[0].prompt,/参考图 1：人物身份/);
  assert.match(covers[1].prompt,/参考图 2：人物身份\n参考图 3：服装材质/);
  assert.equal(run(args.slice(0,-2),'').status,1);
});

test('history saves only reusable settings, respects opt-out and cannot trigger uploads or control flags', t => {
  const { dir, run } = fixture(t, "return Response.json({data:[{url:'https://example.com/result.png'}]});");
  const first = run(['--prompt','茶','--style','电影感','--size','3:4','--resolution','2k']);
  const original = JSON.parse(first.stdout);
  const saved = readFileSync(original.history,'utf8');
  assert.doesNotMatch(saved,/offline-test-key|example\.com|base64/);
  const record = JSON.parse(saved);
  assert.equal(record.status,'completed');
  assert.equal(JSON.parse(run(['--list-history'],'').stdout)[0].file,original.history);
  Object.assign(record.parameters, { image:['other.jpg'], out:'evil.png', count:'12', 'confirm-codex-key':true });
  writeFileSync(original.history,JSON.stringify(record));
  const plan = JSON.parse(run(['--from-history',original.history,'--dry-run','--resolution','4k'],'').stdout);
  assert.equal(plan.expectedRequests,1);
  assert.equal(plan.requests[0].referenceCount,0);
  assert.equal(plan.requests[0].size,'3:4');
  assert.equal(plan.requests[0].resolution,'4k');
  assert.match(plan.requests[0].prompt,/电影感/);
  const second = run(['--prompt','private','--no-history','--out','secret.png']);
  assert.equal(second.status,0,second.stderr);
  assert.equal(existsSync(path.join(dir,'secret.json')),false);
  const edit = JSON.parse(run(['--image','https://example.com/source?signature=x']).stdout);
  assert.doesNotMatch(readFileSync(edit.history,'utf8'),/signature|example\.com/);
  assert.equal(run(['--from-history',edit.history,'--dry-run'],'').status,1);
});

test('batch preflights every path, sends one request at a time and stops at first uncertainty', t => {
  const {dir,run} = fixture(t,`
    globalThis.n = (globalThis.n ?? 0) + 1;
    assert.equal(JSON.parse(init.body).n,1);
    if (globalThis.n > 2) process.abort();
    if (globalThis.n === 2) return new Response('busy',{status:503});
    return Response.json({data:[{b64_json:'${png}'}]});
  `);
  const args = ['--count','3','--prompt','春茶','--out','tea.png'];
  assert.equal(JSON.parse(run([...args,'--dry-run'],'').stdout).expectedRequests,3);
  const result = run(args);
  assert.equal(result.status,1);
  const partial = JSON.parse(result.stdout);
  assert.equal(partial.failedIndex,2);
  assert.equal(partial.notStarted,1);
  assert.equal(partial.results.length,1);
  assert.ok(existsSync(path.join(dir,'tea-01.png')));
  assert.ok(!existsSync(path.join(dir,'tea-03.png.simirouter-lock')));
  writeFileSync(path.join(dir,'batch-03.png'),'old');
  assert.doesNotMatch(run([...args.slice(0,-1),'batch.png']).stderr,/开始请求/);
  assert.doesNotMatch(run(['--count','0','--prompt','poster']).stderr,/开始请求/);
});

test('compact style discovery and SVG previews work without API or credentials', t => {
  const {dir,run} = fixture(t,'process.abort()');
  assert.equal(Object.keys(JSON.parse(run(['--style-groups'],'').stdout)).length,6);
  assert.match(run(['--style-info','京野范儿'],'').stdout,/燕山/);
  const res = run(['--style-cards','品牌极简，透明水彩,电影感','--out-dir','samples'],'');
  assert.equal(res.status,0,res.stderr);
  assert.equal(JSON.parse(res.stdout).paths.length,3);
  assert.match(readFileSync(path.join(dir,'samples','品牌极简.svg'),'utf8'),/<svg/);
  assert.equal(run(['--style-cards','all','--dry-run'],'').status,1);
});

test('offline version metadata matches the actual styles and fonts', t => {
  const {run} = fixture(t,'process.abort()');
  const version = JSON.parse(run(['--version'],'').stdout);
  const catalog = JSON.parse(run(['--list-styles'],'').stdout);
  assert.match(version.version,/^\d+\.\d+\.\d+$/);
  assert.equal(version.stylePresets,Object.keys(catalog.styles).length);
  assert.equal(version.fontPresets,Object.keys(catalog.fonts).length);
});

test('dry-run validates an explicit output parent and option values without creating directories', t => {
  const {dir,run} = fixture(t,'process.abort()');
  const args = ['--dry-run','--prompt','test','--count','2'];
  assert.equal(run([...args,'--out','missing/pic.png'],'').status,1);
  assert.equal(existsSync(path.join(dir,'missing')),false);
  assert.equal(run([...args,'--key-source','bad'],'').status,1);
  assert.equal(run([...args,'--out','ok.png'],'').status,0);
  assert.equal(existsSync(path.join(dir,'ok-01.png.simirouter-lock')),false);
});
