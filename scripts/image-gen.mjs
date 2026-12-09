#!/usr/bin/env node
import { homedir } from 'node:os';
import { lstat, open, readFile, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

const gateway = 'https://api.dwchainless.com/v1/images/';
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function usableKey(value) {
  const key = typeof value === 'string' ? value.trim() : '';
  if (/^[\x21-\x7e]+$/.test(key) && !/^(sk-x+|PASTE_API_KEY_HERE)$/i.test(key)) return key;
}

async function localText(file) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'EISDIR'].includes(error.code)) return '';
    throw error;
  }
}

async function codexKey() {
  const folder = process.env.CODEX_HOME || path.join(homedir(), '.codex');
  if (!path.isAbsolute(folder)) throw new Error('CODEX_HOME 须为绝对路径。');
  const raw = await localText(path.join(folder, 'auth.json'));
  if (!raw) return;
  let auth;
  try {
    auth = JSON.parse(raw);
  } catch (error) {
    if (error instanceof SyntaxError) return;
    throw error;
  }
  // A ChatGPT session can coexist with a stale API-key field.
  if (auth?.auth_mode != null && auth.auth_mode !== 'apikey') return;
  return usableKey(auth?.OPENAI_API_KEY);
}

async function resolveApiKey() {
  const codex = await codexKey();
  if (codex) return { key: codex, source: 'Codex auth.json' };
  const fallback = usableKey(process.env.IMAGE_GEN_API_KEY);
  if (fallback) return { key: fallback, source: 'IMAGE_GEN_API_KEY' };
  throw new Error('未找到可用的 SimiRouter 密钥。请在 ~/.codex/auth.json 设置 OPENAI_API_KEY，或配置 IMAGE_GEN_API_KEY。');
}

function httpsImage(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('图片链接须使用 HTTPS，且不能包含账号密码。');
  }
  return url.href;
}

async function reference(value) {
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(value)) return httpsImage(value);
  if (!(await stat(value)).isFile()) throw new Error('请选择本地图片文件。');
  const bytes = await readFile(value);
  let mime;
  if (bytes.subarray(0, 8).equals(pngSignature)) mime = 'image/png';
  else if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
    mime = 'image/jpeg';
  else if (
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP'
  )
    mime = 'image/webp';
  else throw new Error('本地参考图须为 PNG、JPEG 或 WebP。');
  return 'data:' + mime + ';base64,' + bytes.toString('base64');
}

async function main() {
  const { values } = parseArgs({
    options: {
      check: { type: 'boolean' },
      prompt: { type: 'string' },
      image: { type: 'string', multiple: true, default: [] },
      model: { type: 'string' },
      size: { type: 'string', default: '1024x1024' },
      resolution: { type: 'string' },
      quality: { type: 'string' },
      'response-format': { type: 'string' },
      out: { type: 'string' },
    },
  });
  const credentials = await resolveApiKey();
  if (values.check) {
    console.log(`离线检查通过，凭据来源为 ${credentials.source}。`);
    return;
  }
  const editing = values.image.length > 0;
  const prompt =
    values.prompt?.trim() ||
    (editing ? '根据参考图生成一张新图，保留主体和主要构图。' : '');
  if (!prompt) throw new Error('请通过 --prompt 描述想生成的图片。');

  const ratio = /^(?:[1-9]\d*(?:\.\d+)?):(?:[1-9]\d*(?:\.\d+)?)$/.test(
    values.size
  );
  if (
    !ratio &&
    values.size !== 'auto' &&
    !/^[1-9]\d*x[1-9]\d*$/.test(values.size)
  )
    throw new Error('--size 请使用像素宽x高、宽高比或 auto。');
  const resolution = values.resolution?.toLowerCase();
  if (
    resolution !== undefined &&
    (!ratio || !['1k', '2k', '4k'].includes(resolution))
  )
    throw new Error('--resolution 须配合比例尺寸使用，可选 1k、2k 或 4k。');
  if (
    values.quality !== undefined &&
    ![
      'auto',
      'low',
      'medium',
      'high',
      'xhigh',
      'max',
      'standard',
      'hd',
    ].includes(values.quality)
  )
    throw new Error('--quality 值无效，请检查模型支持的质量选项。');
  const responseFormat = values['response-format'];
  if (
    responseFormat !== undefined &&
    !['url', 'b64_json'].includes(responseFormat)
  )
    throw new Error('--response-format 可选 url 或 b64_json。');

  const output = path.resolve(
    values.out || 'generated-image-' + Date.now() + '.png'
  );
  if (path.extname(output).toLowerCase() !== '.png')
    throw new Error('请选择 .png 输出路径。');
  if (!(await stat(path.dirname(output))).isDirectory())
    throw new Error('请选择已有的输出目录。');
  try {
    await lstat(output);
    throw new Error('输出文件已存在，请换一个文件名。');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const body = {
    model:
      values.model || process.env.IMAGE_GEN_MODEL || 'gpt-image-2.6-sunburst',
    prompt,
    size: values.size,
    n: 1,
    output_format: 'png',
    ...(resolution !== undefined && { resolution }),
    ...(values.quality !== undefined && { quality: values.quality }),
    ...(responseFormat !== undefined && { response_format: responseFormat }),
  };
  if (editing) {
    body.images = [];
    for (const image of values.image)
      body.images.push({ image_url: await reference(image) });
  }
  const response = await fetch(gateway + (editing ? 'edits' : 'generations'), {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(600_000),
    headers: {
      Authorization: 'Bearer ' + credentials.key,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!response.ok)
    throw new Error(
      'SimiRouter 返回 HTTP ' +
        response.status +
        '，请核对密钥分组、模型权限和使用日志。'
    );
  const result = await response.json();
  const image = result?.data?.[0];
  if (result?.error || image?.error || !image)
    throw new Error('响应缺少最终图片，请核对使用日志。');
  if (!image.b64_json && image.url) {
    const dimensions = [image.width, image.height];
    const reportedSize = dimensions.every(
      (n) => Number.isSafeInteger(n) && n > 0
    )
      ? dimensions.join('x')
      : [image.size, result.size].find(
          (s) => typeof s === 'string' && /^[1-9]\d*x[1-9]\d*$/.test(s)
        );
    console.log(
      JSON.stringify({ url: httpsImage(image.url), size: reportedSize })
    );
    return;
  }
  if (typeof image.b64_json !== 'string') throw new Error('响应缺少图片数据。');
  const bytes = Buffer.from(image.b64_json, 'base64');
  if (
    bytes.length < 45 ||
    !bytes.subarray(0, 8).equals(pngSignature) ||
    bytes.toString('ascii', 12, 16) !== 'IHDR' ||
    bytes.toString('ascii', bytes.length - 8, bytes.length - 4) !== 'IEND'
  )
    throw new Error('响应中的 PNG 数据不完整。');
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
  console.log(
    JSON.stringify({
      path: output,
      size: bytes.readUInt32BE(16) + 'x' + bytes.readUInt32BE(20),
    })
  );
}

main().catch((error) => {
  if (error.name === 'TimeoutError')
    console.error('请求超时，请先查 SimiRouter 使用日志。');
  else if (error.code?.startsWith('ERR_PARSE_ARGS'))
    console.error('命令行参数无效，请参阅 SKILL.md。');
  else if (error instanceof TypeError || error instanceof SyntaxError)
    console.error('网络请求、链接或返回格式异常。');
  else if (error.code)
    console.error('参数或文件操作失败（' + error.code + '）。');
  else console.error(error.message);
  process.exitCode = 1;
});
