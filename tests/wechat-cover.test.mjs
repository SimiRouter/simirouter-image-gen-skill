import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const { PNG } = createRequire(import.meta.url)('../scripts/vendor/pngjs.cjs');
const cli = fileURLToPath(new URL('../scripts/image-gen.mjs', import.meta.url));
const style = '水彩';
const quality = 'high';
const widePrompt = '仅横图的描述';
const squarePrompt = '仅方图的描述';
const red = [255, 0, 0, 255];
const blue = [0, 0, 255, 255];
const filenames = ['cover-wide.png', 'cover-square.png', 'cover-combined.png'];
const gateway = 'https://api.dwchainless.com/v1/images/';

function solidPng(width, height, color) {
  return PNG.sync.write({ width, height, data: Buffer.alloc(width * height * 4, Buffer.from(color)) });
}

function fixture(t, responses = []) {
  const dir = mkdtempSync(path.join(tmpdir(), 'simirouter-wechat-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const preload = path.join(dir, 'mock.mjs');
  const requestLog = path.join(dir, 'requests.jsonl');
  const downloadLog = path.join(dir, 'downloads.jsonl');
  writeFileSync(preload, `
import { appendFileSync } from 'node:fs';
const responses = ${JSON.stringify(responses)};
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith('https://images.example.test/')) {
    if (init.method && init.method !== 'GET') throw new Error('Expected GET');
    if (new Headers(init.headers).has('authorization')) throw new Error('Unexpected credential');
    appendFileSync(${JSON.stringify(downloadLog)}, JSON.stringify(String(url)) + '\\n');
    const png = ${JSON.stringify({ [wideLink]: wideResponse.png, [squareLink]: squareResponse.png })}[String(url)];
    if (!png) throw new Error('Unexpected download');
    return new Response(Buffer.from(png, 'base64'));
  }
  const request = { url: String(url), method: init.method, body: JSON.parse(init.body) };
  appendFileSync(${JSON.stringify(requestLog)}, JSON.stringify(request) + '\\n');
  const response = responses.shift();
  if (!response || request.url !== response.url) throw new Error('Unexpected request');
  return response.status
    ? new Response('mock gateway failure', { status: response.status })
    : Response.json({ data: [{ b64_json: response.png, url: response.link }] });
};
`);
  return {
    dir,
    run(args, outDir = './pair', sharedStyle = style, key = 'offline-test-key') {
      writeFileSync(requestLog, '');
      writeFileSync(downloadLog, '');
      const result = spawnSync(
        process.execPath,
        ['--import', pathToFileURL(preload).href, cli, '--size', 'wechat',
          ...(sharedStyle ? ['--style', sharedStyle] : []),
          ...(outDir ? ['--out-dir', outDir] : []), ...args],
        {
          cwd: dir,
          encoding: 'utf8',
          env: {
            SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR,
            HOME: dir, USERPROFILE: dir, CODEX_HOME: dir, IMAGE_GEN_API_KEY: key,
          },
          timeout: 15000,
        },
      );
      assert.ifError(result.error);
      const requests = readFileSync(requestLog, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
      const downloads = readFileSync(downloadLog, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
      return { ...result, requests, downloads };
    },
  };
}

const wideArgs = ['--wide-prompt', widePrompt];
const squareArgs = ['--square-prompt', squarePrompt];
const wideLink = 'https://images.example.test/wide.png';
const squareLink = 'https://images.example.test/square.png';

function coverResponses(wideWidth, wideHeight, squareWidth) {
  return [
    { url: gateway + 'generations', png: solidPng(wideWidth, wideHeight, red).toString('base64') },
    { url: gateway + 'edits', png: solidPng(squareWidth, squareWidth, blue).toString('base64') },
  ];
}

const [wideResponse, squareResponse] = coverResponses(2048, 880, 2048);

function assertRequest({ url, method, body }, endpoint, size, prompt, excluded) {
  assert.equal(url, gateway + endpoint);
  assert.equal(method, 'POST');
  assert.equal(body.size, size);
  assert.equal(body.n, 1);
  assert.equal(body.output_format, 'png');
  assert.equal(body.response_format, 'url');
  assert.equal(body.quality, quality);
  assert.ok(body.prompt.includes(style), body.prompt);
  assert.ok(body.prompt.includes(prompt), body.prompt);
  assert.ok(!body.prompt.includes(excluded), body.prompt);
}

function referenceBytes(request) {
  assert.equal(request.body.images.length, 1);
  const prefix = 'data:image/png;base64,';
  const url = request.body.images[0].image_url;
  assert.ok(url.startsWith(prefix));
  return Buffer.from(url.slice(prefix.length), 'base64');
}

function pixel(image, x, y) {
  const offset = (y * image.width + x) * 4;
  return Array.from(image.data.subarray(offset, offset + 4));
}

function readPng(dir, filename, width, height) {
  const image = PNG.sync.read(readFileSync(path.join(dir, filename)));
  assert.equal(image.width, width, filename);
  assert.equal(image.height, height, filename);
  return image;
}

function assertCovers(dir, tier = '2k') {
  const dimensions = {
    '1k': [1024, 436, 1024],
    '2k': [2048, 872, 2048],
    '4k': [3840, 1634, 2160],
  }[tier];
  const [wideWidth, wideHeight, squareWidth] = dimensions;
  const wide = readPng(dir, filenames[0], wideWidth, wideHeight);
  const square = readPng(dir, filenames[1], squareWidth, squareWidth);
  const combined = readPng(dir, filenames[2], wideWidth + wideHeight, wideHeight);
  assert.deepEqual(pixel(wide, Math.floor(wideWidth / 2), Math.floor(wideHeight / 2)), red);
  assert.deepEqual(pixel(square, Math.floor(squareWidth / 2), Math.floor(squareWidth / 2)), blue);
  assert.deepEqual(pixel(combined, wideWidth - 1, Math.floor(wideHeight / 2)), red);
  assert.deepEqual(pixel(combined, wideWidth, Math.floor(wideHeight / 2)), blue);
}

test('WeChat size generates a wide cover then uses it as a style reference for the square cover', (t) => {
  const { dir, run } = fixture(t, [wideResponse, squareResponse]);
  const res = run([...wideArgs, ...squareArgs]);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.requests.length, 2);
  const [wide, square] = res.requests;
  assertRequest(wide, 'generations', '2048x880', widePrompt, squarePrompt);
  assert.ok(!wide.body.images?.length);
  assertRequest(square, 'edits', '2048x2048', squarePrompt, widePrompt);
  const reference = PNG.sync.read(referenceBytes(square));
  assert.equal(reference.width, 2048);
  assert.equal(reference.height, 872);
  assert.deepEqual(pixel(reference, 1024, 436), red);
  assertCovers(path.join(dir, 'pair'));
  assert.equal(existsSync(path.join(dir, 'history')), false);
});

test('WeChat size rejects either missing prompt before requesting an image', (t) => {
  const { run } = fixture(t);
  for (const [args, missing] of [[wideArgs, '--square-prompt'], [squareArgs, '--wide-prompt']]) {
    const res = run(args);
    assert.equal(res.status, 1, res.stderr);
    assert.ok(res.stderr.includes(missing), res.stderr);
    assert.deepEqual(res.requests, []);
  }
});

test('WeChat size detects each output collision before requesting an image', (t) => {
  const { dir, run } = fixture(t);
  const pair = path.join(dir, 'pair');
  mkdirSync(pair);
  for (const filename of filenames) {
    const existing = path.join(pair, filename);
    writeFileSync(existing, 'existing file');
    const res = run([...wideArgs, ...squareArgs]);
    assert.equal(res.status, 1, res.stderr);
    assert.deepEqual(res.requests, []);
    assert.equal(readFileSync(existing, 'utf8'), 'existing file');
    rmSync(existing);
  }
});

test('a failed square request leaves the wide output and sends no retry', (t) => {
  const { dir, run } = fixture(t, [
    { url: gateway + 'generations', link: wideLink },
    { url: gateway + 'edits', status: 503 },
  ]);
  const res = run([...wideArgs, ...squareArgs]);
  assert.equal(res.status, 1, res.stderr);
  assert.deepEqual(res.requests.map(({ url }) => url), [gateway + 'generations', gateway + 'edits']);
  const pair = path.join(dir, 'pair');
  assert.deepEqual(JSON.parse(res.stdout), {
    wide: path.join(pair, filenames[0]), wideSize: '2048x872', wideUrl: wideLink, incomplete: true,
  });
  const wide = readPng(pair, filenames[0], 2048, 872);
  assert.deepEqual(pixel(wide, 1024, 436), red);
  assert.equal(existsSync(path.join(pair, filenames[1])), false);
  assert.equal(existsSync(path.join(pair, filenames[2])), false);
});

test('smaller images retain native pixels and explicit quality and format apply to both covers', (t) => {
  const { dir, run } = fixture(t, coverResponses(1888, 800, 1024));
  const res = run([...wideArgs, ...squareArgs, '--quality', 'medium', '--response-format', 'b64_json']);
  assert.equal(res.status, 0, res.stderr);
  for (const { body } of res.requests) {
    assert.equal(body.quality, 'medium');
    assert.equal(body.response_format, 'b64_json');
  }
  const output = JSON.parse(res.stdout);
  assert.equal(output.wideSize, '1880x800');
  assert.equal(output.squareSize, '1024x1024');
  assert.equal(output.size, '2680x800');
  readPng(path.join(dir, 'pair'), filenames[2], 2680, 800);
});

test('WeChat size resumes with an existing wide PNG and requests only an edit', (t) => {
  const { dir, run } = fixture(t, [squareResponse]);
  const input = solidPng(2048, 872, red);
  const source = path.join(dir, 'existing-wide.png');
  writeFileSync(source, input);
  const res = run(['--reuse-wide', 'existing-wide.png', ...squareArgs], './pair2');
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.requests.length, 1);
  assertRequest(res.requests[0], 'edits', '2048x2048', squarePrompt, widePrompt);
  const reference = PNG.sync.read(referenceBytes(res.requests[0]));
  assert.equal(reference.width, 2048);
  assert.equal(reference.height, 872);
  assert.deepEqual(pixel(reference, 1024, 436), red);
  assert.deepEqual(readFileSync(source), input);
  assert.deepEqual(readFileSync(path.join(dir, 'pair2', filenames[0])), input);
  assertCovers(path.join(dir, 'pair2'));
});

test('a theme alone is enough and --out names the combined image', (t) => {
  const { dir, run } = fixture(t, [wideResponse, squareResponse]);
  const res = run(['--prompt', '春茶上市', '--out', 'tea.png'], '', '');
  assert.equal(res.status, 0, res.stderr);
  const output = JSON.parse(res.stdout);
  assert.equal(output.path, path.join(dir, 'tea.png'));
  assert.equal(output.size, '2920x872');
  assert.equal(output.wideSize, '2048x872');
  assert.equal(output.squareSize, '2048x2048');
  assert.equal(output.wideUrl, undefined);
  assert.equal(output.squareUrl, undefined);
  assert.deepEqual(res.downloads, []);
  assert.equal(res.requests.length, 2);
  for (const { body } of res.requests) {
    assert.ok(body.prompt.includes('春茶上市'));
    assert.equal(body.model, 'gpt-image-2.6-sunburst');
  }
  readPng(dir, 'tea-wide.png', 2048, 872);
  readPng(dir, 'tea-square.png', 2048, 2048);
  readPng(dir, 'tea.png', 2920, 872);
});

const articleTitle = '春茶上市！今年第一杯，怎么选？';

test('an article title alone generates both covers with a text-free wide cover', (t) => {
  const { run } = fixture(t, [wideResponse, squareResponse]);
  const res = run(['--article-title', articleTitle], './article', '');
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.requests.length, 2);
  const [wide, square] = res.requests;
  assert.ok(wide.body.prompt.includes(articleTitle), wide.body.prompt);
  assert.match(wide.body.prompt, /无文字/);
  assert.ok(square.body.prompt.includes(articleTitle), square.body.prompt);
});

test('square text stays on the square while the wide cover defaults to visual mode', (t) => {
  const { run } = fixture(t, [wideResponse, squareResponse]);
  const squareText = '一盏新绿';
  const res = run(['--article-title', articleTitle, '--square-text', squareText]);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.requests.length, 2);
  const [wide, square] = res.requests;
  assert.ok(!wide.body.prompt.includes(squareText), wide.body.prompt);
  assert.match(wide.body.prompt, /无文字/);
  assert.ok(square.body.prompt.includes(squareText), square.body.prompt);
  assert.match(square.body.prompt, /杂志标题.*\n.*错落/);
  assert.doesNotMatch(wide.body.prompt, /标题设计/);
});

test('both covers share the style, but only a lettered cover gets the selected font', (t) => {
  const { run } = fixture(t, [wideResponse, squareResponse]);
  const res = run(['--article-title', articleTitle, '--wide-mode', 'visual',
    '--square-text', '一盏新绿', '--font', '灵动手写'], './style', '京野范儿+水墨风');
  assert.equal(res.status, 0, res.stderr);
  const [wide, square] = res.requests;
  for (const { body } of res.requests) assert.match(body.prompt, /燕山.*宣纸/);
  assert.doesNotMatch(wide.body.prompt, /灵动手写/);
  assert.match(square.body.prompt, /灵动手写/);
  assert.doesNotMatch(square.body.prompt, /杂志标题/);
});

test('full wide mode preserves the original article title and its punctuation', (t) => {
  const { run } = fixture(t, [wideResponse, squareResponse]);
  const res = run(['--article-title', articleTitle, '--wide-mode', 'full']);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.requests.length, 2);
  const { prompt } = res.requests[0].body;
  assert.ok(prompt.includes('本图只写') && prompt.includes(articleTitle), prompt);
  assert.doesNotMatch(prompt, /无文字/);
  assert.match(res.requests[1].body.prompt, /无文字/);
});

test('short mode asks for a brief headline only on the wide cover when no copy is supplied', (t) => {
  const { run } = fixture(t, [wideResponse, squareResponse]);
  const res = run(['--article-title', articleTitle, '--wide-mode', 'short']);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.requests[0].body.prompt, /提炼.*4～8 字/);
  assert.doesNotMatch(res.requests[1].body.prompt, /提炼/);
});

test('short wide mode takes independent text and reuses the square without a request', (t) => {
  const { dir, run } = fixture(t, [{ ...wideResponse, url: gateway + 'edits' }]);
  const originalSquare = Buffer.from(squareResponse.png, 'base64');
  writeFileSync(path.join(dir, 'square.png'), originalSquare);
  const wideText = '春日尝鲜';
  const res = run([
    '--article-title', articleTitle, '--wide-mode', 'short', '--wide-text', wideText,
    '--reuse-square', 'square.png',
  ]);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.requests.length, 1);
  const [wide] = res.requests;
  assertRequest(wide, 'edits', '2048x880', wideText, squarePrompt);
  assert.doesNotMatch(wide.body.prompt, /无文字/);
  assert.deepEqual(referenceBytes(wide), originalSquare);
  assert.deepEqual(readFileSync(path.join(dir, 'pair', filenames[1])), originalSquare);
});

test('invalid cover text options fail before any request', (t) => {
  const { run } = fixture(t);
  for (const [args, invalidOptions] of [
    [['--wide-mode', 'long'], ['--wide-mode']],
    [['--wide-mode', 'full'], ['--article-title']],
    [['--wide-mode', 'full', '--article-title', articleTitle, '--wide-text', '新茶'], ['--article-title', '--wide-text']],
    [['--square-text', '  '], ['--square-text']],
    [['--wide-mode', 'visual', '--wide-text', '春日尝鲜'], ['--wide-mode', '--wide-text']],
    [['--reuse-wide', 'wide.png', '--wide-text', '春日尝鲜'], ['--reuse-wide', '--wide-text']],
    [['--reuse-square', 'square.png', '--square-text', '一盏新绿'], ['--reuse-square', '--square-text']],
  ]) {
    const res = run(['--prompt', '春茶上市', ...args]);
    assert.equal(res.status, 1, res.stderr);
    for (const option of invalidOptions) assert.ok(res.stderr.includes(option), res.stderr);
    assert.deepEqual(res.requests, []);
    assert.deepEqual(res.downloads, []);
  }
});

for (const [tier, wideWidth, wideHeight, squareWidth] of [
  ['1k', 1024, 448, 1024],
  ['4k', 3840, 1648, 2160],
]) {
  test('WeChat size accepts the explicit ' + tier + ' tier', (t) => {
    const { dir, run } = fixture(t, coverResponses(wideWidth, wideHeight, squareWidth));
    const res = run([...wideArgs, ...squareArgs, '--resolution', tier], tier);
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.requests.map(({ body }) => body.size), [
      wideWidth + 'x' + wideHeight, squareWidth + 'x' + squareWidth,
    ]);
    for (const { body } of res.requests) assert.equal(body.quality, quality);
    assertCovers(path.join(dir, tier), tier);
  });
}

test('changing only the wide cover preserves the square and keeps it on the right', (t) => {
  const { dir, run } = fixture(t, [{ ...wideResponse, url: gateway + 'edits' }]);
  writeFileSync(path.join(dir, 'square.png'), Buffer.from(squareResponse.png, 'base64'));
  const res = run(['--reuse-square', 'square.png', ...wideArgs]);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.requests.length, 1);
  assertRequest(res.requests[0], 'edits', '2048x880', widePrompt, squarePrompt);
  const ref = PNG.sync.read(referenceBytes(res.requests[0]));
  assert.equal(ref.width, 2048);
  assert.deepEqual(pixel(ref, 4, 4), blue);
  assertCovers(path.join(dir, 'pair'));
});

test('URL-only responses are downloaded without credentials and original references stay ordered', (t) => {
  const { dir, run } = fixture(t, [
    { url: gateway + 'edits', link: wideLink },
    { url: gateway + 'edits', link: squareLink },
  ]);
  const ref = 'https://images.example.test/brand.png';
  const res = run([...wideArgs, ...squareArgs, '--image', ref], '');
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(res.downloads, [wideLink, squareLink]);
  const output = JSON.parse(res.stdout);
  const pair = path.dirname(output.path);
  assert.equal(path.dirname(pair), path.join(dir, 'history'));
  assert.match(path.basename(pair), /^wechat-cover-\d+$/);
  assert.deepEqual([output.wide, output.square, output.path], filenames.map(file => path.join(pair, file)));
  assert.equal(output.wideUrl, wideLink);
  assert.equal(output.squareUrl, squareLink);
  assert.equal(output.url, undefined);
  assert.equal(output.size, '2920x872');
  assert.deepEqual(res.requests[0].body.images, [{ image_url: ref }]);
  assert.match(res.requests[1].body.images[0].image_url, /^data:image\/png;base64,/);
  assert.deepEqual(res.requests[1].body.images.slice(1), [{ image_url: ref }]);
  assertCovers(pair);
});

test('two existing panels can be recombined in place offline without credentials or overwrites', t => {
  const {dir, run} = fixture(t);
  const pair = path.join(dir,'pair');
  mkdirSync(pair);
  const left = solidPng(1024,436,red);
  writeFileSync(path.join(pair,filenames[0]),left);
  writeFileSync(path.join(pair,filenames[1]),solidPng(1024,1024,blue));
  const args = ['--reuse-wide','pair/cover-wide.png','--reuse-square','pair/cover-square.png'];
  const res = run(args, './pair', '', '');
  assert.equal(res.status,0,res.stderr);
  assert.deepEqual(res.requests,[]);
  assert.deepEqual(res.downloads,[]);
  assertCovers(pair,'1k');
  assert.deepEqual(readFileSync(path.join(pair,filenames[0])),left);
  assert.equal(run(args,'./pair','','').status,1);
  assert.equal(run([...args,'--prompt','new'],'./other','','').status,1);
});

test('dry-run reports two, one or zero cover requests without creating files or needing a key', t => {
  const {dir,run} = fixture(t);
  writeFileSync(path.join(dir,'w.png'),solidPng(1024,436,red));
  writeFileSync(path.join(dir,'s.png'),solidPng(1024,1024,blue));
  for (const [count, ...args] of [[2,'--prompt','春茶'], [1,'--reuse-wide','w.png','--square-text','春茶'],
    [0,'--reuse-wide','w.png','--reuse-square','s.png']]) {
    const res = run(['--dry-run', ...args], './pair', '', '');
    assert.equal(res.status,0,res.stderr);
    assert.deepEqual(res.requests,[]);
    assert.deepEqual(res.downloads,[]);
    assert.equal(JSON.parse(res.stdout).expectedRequests,count);
    assert.equal(existsSync(path.join(dir,'pair')),false);
  }
});

test('editing one cover uses the previous panel first, keeps its copy, tier and the untouched panel', t => {
  const base = coverResponses(1024,448,1024);
  const {dir,run} = fixture(t, [
    {...base[1], url:gateway + 'edits'},
  ]);
  const wide = solidPng(1024,436,red);
  const square = solidPng(1024,1024,blue);
  writeFileSync(path.join(dir,'wide.png'),wide);
  writeFileSync(path.join(dir,'square.png'),square);
  writeFileSync(path.join(dir,'old.json'),JSON.stringify({schema:'simirouter-image-gen/1',referenceCount:0,
    parameters:{size:'wechat', resolution:'1k', style:'透明水彩','square-text':'早春上市',
      'wide-text':'宽图标题','square-prompt':'旧方图','article-title':'第一杯春茶'}}));
  const args = ['--from-history','old.json','--reuse-wide','wide.png','--edit-square','square.png','--square-prompt','只改成暖色'];
  const plan = run([...args,'--dry-run'],'./pair','','');
  assert.equal(JSON.parse(plan.stdout).requests[0].referenceCount,2);
  const result = run(args,'./pair','');
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.requests.length,1);
  const {body} = result.requests[0];
  assert.equal(body.size,'1024x1024');
  assert.match(body.prompt,/早春上市/);
  assert.match(body.prompt,/只改成暖色/);
  assert.doesNotMatch(body.prompt,/宽图标题|默认无文字/);
  assert.deepEqual(body.images.map(r=>r.image_url.split(',')[1]),[square.toString('base64'),wide.toString('base64')]);
  const output = JSON.parse(result.stdout);
  assert.deepEqual(readFileSync(output.wide),wide);
  assert.equal(JSON.parse(readFileSync(output.history)).parameters['wide-text'],'宽图标题');
  const bad = run(['--edit-square','square.png','--prompt','test'],'./bad');
  assert.equal(bad.status,1);
  assert.deepEqual(bad.requests,[]);
});

test('batch cover variants keep one square across independent output folders', t => {
  const wide = {url:gateway+'edits',png:solidPng(1024,448,red).toString('base64')};
  const {dir,run} = fixture(t,[wide,wide]);
  writeFileSync(path.join(dir,'s.png'),solidPng(1024,1024,blue));
  const args = ['--count','2','--reuse-square','s.png','--wide-prompt','水彩海边','--resolution','1k'];
  const plan = JSON.parse(run([...args,'--dry-run']).stdout);
  assert.equal(plan.expectedRequests,2);
  const res = run(args);
  assert.equal(res.status,0,res.stderr);
  assert.equal(res.requests.length,2);
  const {results} = JSON.parse(res.stdout);
  assert.equal(results.length,2);
  assert.notEqual(results[0].path,results[1].path);
  assert.deepEqual(readFileSync(results[0].square),readFileSync(results[1].square));
});

test('explicit title modes override prior text and switching job type resets the cover tier', t => {
  const {dir,run} = fixture(t);
  const save = parameters => writeFileSync(path.join(dir,'old.json'), JSON.stringify({
    schema:'simirouter-image-gen/1',referenceCount:0,parameters,
  }));
  const preview = (...args) => {
    const result = run(['--dry-run','--from-history','old.json',...args],'./pair','','');
    assert.equal(result.status,0,result.stderr);
    return JSON.parse(result.stdout).requests;
  };
  save({size:'16:9',resolution:'4k',prompt:'春茶','prompt-mode':'creative'});
  assert.equal(preview()[0].size,'2048x880');
  assert.equal(preview('--resolution','4k')[0].size,'3840x1648');
  save({size:'wechat',prompt:'春茶','wide-text':'旧标题','square-text':'旧方图'});
  const wide = preview('--wide-mode','short')[0];
  assert.match(wide.prompt,/提炼/);
  assert.doesNotMatch(wide.prompt,/旧标题/);
  writeFileSync(path.join(dir,'w.png'),solidPng(1024,436,red));
  writeFileSync(path.join(dir,'s.png'),solidPng(1024,1024,blue));
  const args = ['--edit-square','s.png','--reuse-wide','w.png','--square-prompt','替换标题'];
  assert.doesNotMatch(preview(...args)[0].prompt,/本图只写.*旧方图/);
  const changed = preview(...args,'--square-text','新方图')[0];
  assert.match(changed.prompt,/本图只写.*新方图/);
  assert.doesNotMatch(changed.prompt,/旧方图/);
});

test('a one-side history cannot silently become a new two-request job', t => {
  const {dir,run} = fixture(t);
  writeFileSync(path.join(dir,'edit.json'),JSON.stringify({
    schema:'simirouter-image-gen/1', referenceCount:0, reusedSide:'wide',
    parameters:{size:'wechat',prompt:'春茶',resolution:'1k'},
  }));
  const args = ['--dry-run','--from-history','edit.json'];
  assert.match(run(args).stderr,/--reuse-wide/);
  assert.equal(JSON.parse(run([...args,'--new-pair']).stdout).expectedRequests,2);
  writeFileSync(path.join(dir,'w.png'),solidPng(1024,436,red));
  assert.equal(JSON.parse(run([...args,'--reuse-wide','w.png']).stdout).expectedRequests,1);
});

test('transparent pixels do not tint the downsized square in an offline composite', t => {
  const {dir,run} = fixture(t);
  writeFileSync(path.join(dir,'w.png'),solidPng(47,20,red));
  const pixels = Buffer.alloc(40*40*4,Buffer.from([...red,0,0,255,0]));
  writeFileSync(path.join(dir,'s.png'),PNG.sync.write({width:40,height:40,data:pixels}));
  const res = run(['--reuse-wide','w.png','--reuse-square','s.png'],'./pair','','');
  assert.equal(res.status,0,res.stderr);
  const combined = PNG.sync.read(readFileSync(JSON.parse(res.stdout).path));
  assert.deepEqual(pixel(combined,47,0),[255,0,0,128]);
});
