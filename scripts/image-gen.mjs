#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { access, constants, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { decodePng, historyPath, maxPngBytes, maxPngPixels, pngSignature } from './png.mjs';
import { recordTask, listHistory, inheritSettings } from './history.mjs';
import { reserveOutputs, saveGenerated } from './outputs.mjs';
import { referenceRatio } from './reference-size.mjs';
import { listStyles, styledPrompt } from './styles.mjs';
import { parse as parseToml } from './vendor/smol-toml.cjs';

const gateway = 'https://api.dwchainless.com/v1/images/';
const defaultModel = 'gpt-image-2.6-sunburst';
const codexHome = process.env.CODEX_HOME || path.join(homedir(), '.codex');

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
  const raw = await localText(path.join(codexHome, 'auth.json'));
  if (!raw) return;
  let auth;
  try {
    auth = JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error instanceof SyntaxError) return;
    throw error;
  }
  // A ChatGPT session can coexist with a stale API-key field.
  if (auth?.auth_mode != null && auth.auth_mode !== 'apikey') return;
  return usableKey(auth?.OPENAI_API_KEY);
}

async function activeRouter() {
  const raw = await localText(path.join(codexHome, 'config.toml'));
  if (!raw) return;
  try {
    const config = parseToml(raw.replace(/^\uFEFF/, ''));
    let profile;
    if (config.profile !== undefined) {
      if (typeof config.profile !== 'string') return;
      profile = config.profiles?.[config.profile];
      if (!profile || typeof profile !== 'object' || Array.isArray(profile)) return;
    }
    const name = profile?.model_provider ?? config.model_provider;
    if (typeof name !== 'string') return;
    const provider = config.model_providers?.[name];
    if (typeof provider?.base_url !== 'string') return;
    const url = new URL(provider.base_url);
    // Provider names are arbitrary. Never infer a key's issuer from its prefix.
    if (url.protocol !== 'https:' || url.origin !== new URL(gateway).origin ||
        url.username || url.password) return;
    return provider;
  } catch {
    // TOML diagnostics can include the offending line, including its token.
    return;
  }
}

const approvalFile = path.join(homedir(), '.simirouter-image-gen', 'approved-key.sha256');
const fingerprint = (key) => createHash('sha256').update(key).digest('hex');

async function resolveApiKey(mode = 'auto') {
  if (!['env', 'codex', 'auto'].includes(mode)) throw new Error('--key-source 可选 auto、env 或 codex。');
  if (mode === 'env') {
    const key = usableKey(process.env.IMAGE_GEN_API_KEY);
    if (!key) throw new Error('未设置有效的 IMAGE_GEN_API_KEY。');
    return { key, source: 'IMAGE_GEN_API_KEY' };
  }
  const router = await activeRouter();
  const token = usableKey(router?.experimental_bearer_token);
  if (token) return { key: token, source: 'Codex config.toml' };
  // Older installations may have explicitly approved a SimiRouter key.
  const approved = (await localText(approvalFile)).trim();
  if (router || approved) {
    const key = await codexKey();
    if (key && (approved ? fingerprint(key) === approved : router))
      return { key, source: 'Codex auth.json' };
  }
  if (mode === 'codex') throw new Error('未找到已授权的 Codex 生图凭据。');
  const fallback = usableKey(process.env.IMAGE_GEN_API_KEY);
  if (fallback) return { key: fallback, source: 'IMAGE_GEN_API_KEY' };
  throw new Error('未找到可用的 SimiRouter 密钥，请设置环境变量 IMAGE_GEN_API_KEY。');
}

function imageSize(input, tier) {
  const resolution = tier?.trim().toLowerCase();
  const size = input?.trim() ?? (tier === undefined ? '1024x1024' : '1:1');
  const ratio = /^([1-9]\d*(?:\.\d+)?)\s*[:：]\s*([1-9]\d*(?:\.\d+)?)$/.exec(size);
  if (ratio) {
    if (resolution !== undefined && !['1k', '2k', '4k'].includes(resolution))
      throw new Error('--resolution 可选 1k、2k 或 4k。');
    return { size: ratio[1] + ':' + ratio[2], resolution: resolution ?? '1k' };
  }
  if (resolution !== undefined)
    throw new Error('指定像素或 auto 时请省略 --resolution。');
  if (size.toLowerCase() === 'auto') return { size: 'auto' };
  const pixels = /^([1-9]\d*)\s*[xX×*＊]\s*([1-9]\d*)$/.exec(size);
  if (pixels) {
    const width = Number(pixels[1]);
    const height = Number(pixels[2]);
    if (width * height > maxPngPixels) {
      const scale = Math.sqrt(maxPngPixels / (width * height));
      const w = Math.floor(scale * width);
      const h = Math.floor(scale * height);
      const hint = w && h ? '可考虑接近原比例的 ' + w + 'x' + h + '。' : '';
      throw new Error('指定尺寸超过本地 2400 万像素上限，未发送请求。' + hint);
    }
    return { size: width + 'x' + height };
  }
  throw new Error('--size 请使用像素宽x高、宽高比或 auto。');
}

function httpsImage(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('图片链接须使用 HTTPS，且不能包含账号密码。');
  }
  return url.href;
}

async function reference(value, inferRatio = false) {
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(value)) return { image_url: httpsImage(value) };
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
  return {
    image_url: 'data:' + mime + ';base64,' + bytes.toString('base64'),
    ratio: inferRatio ? referenceRatio(bytes) : undefined,
  };
}

const coverOptions = [
  'article-title', 'wide-mode', 'wide-text', 'square-text',
  'wide-prompt', 'square-prompt', 'reuse-wide', 'reuse-square', 'edit-wide', 'edit-square', 'out-dir',
];

async function singleOutput(out, preview = false) {
  const output = out ? path.resolve(out) : historyPath('generated-image', '.png');
  if (path.extname(output).toLowerCase() !== '.png')
    throw new Error('请选择 .png 输出路径。');
  if (preview && !out) return output;
  const dir = path.dirname(output);
  if (!out) await mkdir(dir, { recursive: true });
  if (!(await stat(dir)).isDirectory()) throw new Error('请选择已有的输出目录。');
  await access(dir, constants.W_OK);
  return output;
}

function showPlan(plan, settings) {
  const expected = plan.requests.length;
  console.log(JSON.stringify({ dryRun: true, expectedRequests: expected, sentRequests: 0,
    ...(expected && { model: settings.model, quality: settings.quality }), ...plan }, null, 2));
}

async function main() {
  const taskStarted = performance.now();
  const { values } = parseArgs({
    options: {
      count: { type: 'string' },
      'new-pair': { type: 'boolean' },
      'list-history': { type: 'boolean' },
      'no-history': { type: 'boolean' },
      'from-history': { type: 'string' },
      'dry-run': { type: 'boolean' },
      'download-only': { type: 'string' },
      'key-source': { type: 'string' },
      check: { type: 'boolean' },
      'style-cards': { type: 'string' },
      'style-groups': { type: 'boolean' },
      version: { type: 'boolean' },
      'style-info': { type: 'string' },
      'list-styles': { type: 'boolean' },
      style: { type: 'string' },
      font: { type: 'string' },
      'confirm-codex-key': { type: 'boolean' },
      prompt: { type: 'string' },
      'prompt-mode': { type: 'string' },
      'image-role': { type: 'string', multiple: true },
      image: { type: 'string', multiple: true, default: [] },
      model: { type: 'string' },
      size: { type: 'string' },
      resolution: { type: 'string' },
      ...Object.fromEntries(coverOptions.map(key => [key, { type: 'string' }])),
      quality: { type: 'string' },
      'response-format': { type: 'string' },
      out: { type: 'string' },
      timeout: { type: 'string', default: '600' },
    },
  });
  if (values.version) {
    console.log(await readFile(new URL('../version.json', import.meta.url), 'utf8'));
    return;
  }
  if (values['style-cards'] !== undefined || values['style-info'] !== undefined || values['style-groups']) {
    const selected = ['style-cards', 'style-info', 'style-groups'].filter(k => values[k] !== undefined);
    if (selected.length !== 1 || values.image.length || Object.keys(values).some(k =>
        ![...selected, 'image', 'timeout'].includes(k) && !(k === 'out-dir' && selected[0] === 'style-cards')))
      throw new Error('请单独使用一个画风预览选项。');
    const { styles, groups } = listStyles();
    if (values['style-groups']) console.log(JSON.stringify(groups));
    else if (values['style-info'] !== undefined) {
      const name = values['style-info'].trim();
      if (!Object.hasOwn(styles, name)) throw new Error('请从 --style-groups 中选择画风。');
      console.log(JSON.stringify({ name, description: styles[name] }));
    } else {
      const { writeStyleCards } = await import('./style-cards.mjs');
      const names = values['style-cards'].split(/[,，]/).map(s => s.trim());
      const dir = values['out-dir'] || historyPath('styles');
      const paths = await writeStyleCards(names.length === 1 && names[0] === 'all' ? [] : names, dir);
      console.log(JSON.stringify({ paths }));
    }
    return;
  }
  if (values['list-history']) {
    console.log(JSON.stringify(await listHistory(), null, 2));
    return;
  }
  if (values['from-history'] !== undefined) await inheritSettings(values, values['from-history']);
  const preview = values['dry-run'];
  if (values['key-source'] !== undefined && !['auto','env','codex'].includes(values['key-source']))
    throw new Error('--key-source 可选 auto、env 或 codex。');
  if (preview && (values.check || values['confirm-codex-key'] || values['list-styles']))
    throw new Error('--dry-run 仅用于预览创作任务。');
  if (values['download-only'] !== undefined) {
    if (values.image.length || Object.keys(values).some(k => !['download-only', 'out', 'timeout', 'image'].includes(k)))
      throw new Error('--download-only 仅能指定下载链接和可选的 --out。');
    const url = httpsImage(values['download-only']);
    const output = await singleOutput(values.out);
    const release = await reserveOutputs([output]);
    try {
      const bytes = await downloadPng(url);
      const png = decodePng(bytes);
      const saved = await saveGenerated(output, bytes);
      console.log(JSON.stringify({ path: saved, size: png.width + 'x' + png.height }));
    } catch (error) {
      error.url = url;
      throw error;
    } finally {
      await release();
    }
    return;
  }
  if (values['list-styles']) {
    console.log(JSON.stringify(listStyles(), null, 2));
    return;
  }
  const isWechat = ['wechat', '公众号双封面'].includes(values.size?.trim().toLowerCase());
  if (values['new-pair'] && (!isWechat || !values['from-history'] || values['reuse-wide'] || values['reuse-square']))
    throw new Error('--new-pair 仅用于从历史重新生成整套双封面。');
  if (isWechat && values['reuse-wide'] && values['reuse-square']) {
    if (values.image.length || Object.keys(values).some(key =>
      !['size', 'reuse-wide', 'reuse-square', 'out', 'out-dir', 'image', 'timeout', 'resolution', 'dry-run'].includes(key)))
      throw new Error('两侧均复用时仅做本地合成，请移除生成参数。');
    const { wechatCover } = await import('./wechat-cover.mjs');
    const combined = await wechatCover(values);
    if (preview) showPlan(combined);
    else console.log(JSON.stringify(combined));
    return;
  }
  if (!preview && (values['key-source'] !== 'env' || values['confirm-codex-key']) && !path.isAbsolute(codexHome)) throw new Error('CODEX_HOME 须为绝对路径。');
  if (values['confirm-codex-key']) {
    const key = await codexKey();
    if (!key) throw new Error('Codex 配置中没有可授权的 API Key。');
    await mkdir(path.dirname(approvalFile), {recursive: true, mode: 0o700});
    await writeFile(approvalFile, fingerprint(key) + '\n', {mode: 0o600});
    console.log('已记录此 Key 用于 SimiRouter 的本机授权，未联网。');
    return;
  }
  const credentials = preview ? undefined : await resolveApiKey(values['key-source']);
  if (values.check) {
    console.log(`离线检查通过，凭据来源为 ${credentials.source}。尚未联网验证生图权限和额度。`);
    return;
  }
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
  const apiTimeout = Number(values.timeout);
  if (!Number.isInteger(apiTimeout) || apiTimeout < 1 || apiTimeout > 3600)
    throw new Error('--timeout 须为 1 到 3600 秒。该超时只限制 SimiRouter 请求。');
  const model = values.model || process.env.IMAGE_GEN_MODEL || defaultModel;
  const mode = values['prompt-mode'] ?? 'smart';
  if (!['original', 'smart', 'creative'].includes(mode)) throw new Error('--prompt-mode 可选 original、smart、creative。');
  if (isWechat && values['prompt-mode']) throw new Error('公众号双封面使用独立的构图及文案规则。');
  if (mode === 'original' && (values.style || values.font))
    throw new Error('原样模式请把画风与字形直接写入 --prompt。');
  const roles = values['image-role'];
  if (roles && (roles.length !== values.image.length || roles.some(role => !role.trim())))
    throw new Error('每张 --image 须按顺序对应一个非空 --image-role。');
  if (roles && mode === 'original') throw new Error('原样模式请在提示词中直接说明参考图分工。');
  if (values.count !== undefined && !/^(?:[1-9]|1[0-2])$/.test(values.count))
    throw new Error('--count 须为 1 到 12 的整数。');
  const count = Number(values.count ?? 1);
  const settings = {
    model,
    n: 1,
    output_format: 'png',
    quality: values.quality ?? 'high',
    response_format: responseFormat ?? 'url',
  };
  if (isWechat) {
    const { wechatCover, prepareCover } = await import('./wechat-cover.mjs');
    const prepared = await prepareCover(values);
    const references = await Promise.all(values.image.map(async file => (await reference(file)).image_url));
    const generate = async (prompt, size, styleImage, original) => {
      const started = performance.now();
      const images = [...references];
      if (styleImage) images.unshift('data:image/png;base64,' + styleImage.toString('base64'));
      if (original) images.unshift('data:image/png;base64,' + original.toString('base64'));
      const body = { ...settings, prompt, size };
      if (images.length) body.images = images.map(image_url => ({ image_url }));
      return requestImage(body, credentials, apiTimeout, started);
    };
    const items = Array.from({ length: count }, (_, i) => ({
      ...values, out: numbered(values.out, i, count),
      'out-dir': count > 1 && values['out-dir'] ? path.join(values['out-dir'], String(i + 1)) : values['out-dir'],
    }));
    const plans = await Promise.all(items.map(item =>
      wechatCover({ ...item, 'plan-only': true }, null, settings, null, prepared)));
    if (preview) {
      showPlan({ requests: plans.flatMap(p => p.requests),
        outputs: count === 1 ? plans[0].outputs : plans.map(p => p.outputs) }, settings);
      return;
    }
    for (const plan of plans) await mkdir(path.dirname(plan.outputs.combined), { recursive: true });
    await sequence(plans.flatMap(plan => Object.values(plan.outputs)), items,
      (item, index) => wechatCover(item, generate, settings, plans[index].outputs, prepared));
    return;
  }
  if (coverOptions.some(key => values[key] !== undefined))
    throw new Error('公众号双封面参数须配合 --size wechat 使用。');
  const prompt = mode === 'original' ? values.prompt : values.prompt?.trim() ||
    (values.image.length ? '根据参考图生成一张新图，保留主体和主要构图。' : '');
  if (!prompt?.trim()) throw new Error('请通过 --prompt 描述想生成的图片。');
  const images = [];
  let ratio;
  for (const file of values.image) {
    const input = await reference(file, !images.length && values.size === undefined);
    if (!images.length) ratio = input.ratio;
    images.push({ image_url: input.image_url });
  }
  const dimensions = imageSize(values.size ?? ratio, values.resolution);
  const outputs = [];
  for (let index = 0; index < count; index++)
    outputs.push(await singleOutput(numbered(values.out, index, count), preview));
  const body = { ...settings, prompt: styledPrompt(prompt, values), ...dimensions };
  if (images.length) body.images = images;
  if (preview) {
    showPlan({ requests: outputs.map(() => ({ ...dimensions, prompt: body.prompt, referenceCount: images.length,
      endpoint: images.length ? 'edits' : 'generations' })), outputs }, settings);
    return;
  }
  await sequence(outputs, outputs, async (output, index) => {
    let source;
    const inputs = { ...values, ...dimensions };
    try {
      source = await requestImage(body, credentials, apiTimeout, index ? performance.now() : taskStarted);
    } catch (error) {
      await recordTask(inputs, settings, {}, error.url ? 'download-failed' : 'unconfirmed', output);
      throw error;
    }
    const { bytes, png, url } = source;
    try {
      const saved = await saveGenerated(output, bytes);
      const result = { path: saved, size: png.width + 'x' + png.height, url };
      result.history = await recordTask(inputs, settings, result, 'completed', saved);
      return result;
    } catch (error) {
      error.url = url;
      throw error;
    }
  });
}

function numbered(out, index, count) {
  if (!out || count === 1) return out;
  const ext = path.extname(out);
  if (ext.toLowerCase() !== '.png') throw new Error('请选择 .png 输出路径。');
  return out.slice(0, -ext.length) + '-' + String(index + 1).padStart(2, '0') + ext;
}

async function sequence(paths, items, run) {
  const release = await reserveOutputs(paths);
  const results = [];
  try {
    for (const [index, item] of items.entries()) {
      results.push(await run(item, index));
    }
    console.log(JSON.stringify(items.length === 1 ? results[0] : { results }));
  } catch (error) {
    if (items.length > 1) {
      error.partial = { ...error.partial, results, failedIndex: results.length + 1,
        notStarted: items.length - results.length - 1 };
    }
    throw error;
  } finally {
    await release();
  }
}

function gatewayError(response, credentials) {
  const { status, headers } = response;
  const message = {
    400: '请核对提示词、尺寸、参考图和请求参数。',
    401: '凭据未通过验证，请检查所选来源。',
    403: '请核对模型权限、渠道分组和访问限制。',
    429: '请求受限，请检查额度和频率。',
    502: '上游网关异常。',
    503: '上游服务暂不可用。',
    504: '上游响应超时。',
  }[status] ?? '请求未成功。';
  const retry = headers.get('retry-after');
  const wait = /^\d{1,8}$/.test(retry) ? Number(retry)
    : /^\w{3}, .* GMT$/.test(retry) ? Math.ceil((Date.parse(retry) - Date.now()) / 1000) : 0;
  const id = headers.get('x-request-id');
  const details = [message, '凭据来源 ' + credentials.source + '。',
    wait > 0 && '服务建议等待 ' + wait + ' 秒。',
    id && /^[\w.-]{1,96}$/.test(id) && !id.includes(credentials.key) && !/^sk-/i.test(id) && '请求 ID ' + id + '。',
    '请先核对使用日志，未自动重发。',
  ].filter(Boolean);
  return new Error('SimiRouter 返回 HTTP ' + status + '，' + details.join(''));
}

async function requestImage(body, credentials, apiTimeout, taskStarted) {
  const payload = JSON.stringify(body);
  const apiStarted = performance.now();
  if (apiStarted - taskStarted >= 60_000)
    throw new Error('本地准备超过 60 秒，未向网关发送请求。');
  process.stderr.write(`[SimiRouter] 开始请求，本地准备 ${((apiStarted - taskStarted) / 1000).toFixed(3)} 秒。\n`);
  let response;
  let raw;
  try {
    response = await fetch(gateway + (body.images ? 'edits' : 'generations'), {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(apiTimeout * 1000),
      headers: {
        Authorization: 'Bearer ' + credentials.key,
        'Content-Type': 'application/json',
      },
      body: payload,
    });
    raw = await response.text();
  } catch (error) {
    process.stderr.write(`[SimiRouter API] 请求失败，等待 ${((performance.now() - apiStarted) / 1000).toFixed(3)} 秒。\n`);
    if (error.name === 'TimeoutError') throw error;
    throw new Error('请求结果未知，请先核对使用日志，勿重复生成。', { cause: error });
  }
  const apiFinished = performance.now();
  if (!response.ok) {
    process.stderr.write(`[SimiRouter API] HTTP ${response.status}，耗时 ${((apiFinished - apiStarted) / 1000).toFixed(3)} 秒。\n`);
    throw gatewayError(response, credentials);
  }
  const result = JSON.parse(raw);
  const image = result?.data?.[0];
  if (result?.error || image?.error || !image)
    throw new Error('响应缺少最终图片，请核对使用日志。');

  // Use only this POST's response, even if the CDN or the local write fails.
  let downloadMs = 0;
  let url;
  const inline = typeof image.b64_json === 'string' && image.b64_json;
  try {
    if (image.url) {
      try {
        url = httpsImage(image.url);
      } catch (error) {
        if (!inline) throw error;
      }
    }
    if (url && (body.response_format === 'url' || !inline)) {
      const started = performance.now();
      try {
        const bytes = await downloadPng(url, !inline);
        downloadMs = performance.now() - started;
        return { bytes, png: decodePng(bytes), url };
      } catch {
        downloadMs ||= performance.now() - started;
        if (!inline) throw new Error('图片已生成，但下载或校验失败。请使用返回的链接重新下载，勿重复生成。');
        console.error('[SimiRouter] 下载或校验失败，改用同一响应中的 Base64 图片。');
      }
    }
    if (!inline) throw new Error('响应缺少图片数据。');
    const bytes = Buffer.from(inline, 'base64');
    return { bytes, png: decodePng(bytes), url };
  } catch (error) {
    error.url = url;
    throw error;
  } finally {
    const apiMs = apiFinished - apiStarted;
    const localMs = performance.now() - taskStarted - apiMs - downloadMs;
    const seconds = ms => (ms / 1000).toFixed(3);
    console.error('[耗时] API ' + seconds(apiMs) + ' 秒，下载 ' + seconds(downloadMs) +
      ' 秒，本地处理 ' + seconds(localMs) + ' 秒。');
  }
}

// Never forward gateway credentials. Validate every redirect before following it.
async function downloadPng(url, retry = true) {
  const signal = AbortSignal.timeout(120_000);
  try {
    return await downloadOnce(url, signal);
  } catch (error) {
    if (!retry || signal.aborted || !(error.retryable || error instanceof TypeError && !error.code)) throw error;
    console.error('[SimiRouter] 下载暂时失败，仅重试一次原图下载。');
    await new Promise(resolve => setTimeout(resolve, 500));
    return downloadOnce(url, signal);
  }
}

async function downloadOnce(url, signal) {
  for (let redirects = 0; redirects <= 3; redirects++) {
    const response = await fetch(url, { method: 'GET', redirect: 'manual', credentials: 'omit', signal });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const target = response.headers.get('location');
      if (!target) throw new Error('图片跳转缺少地址。');
      url = httpsImage(new URL(target, url));
      continue;
    }
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxPngBytes) {
      await response.body?.cancel();
      const error = new Error('无法下载图片或文件过大。');
      error.retryable = [408, 500, 502, 503, 504].includes(response.status);
      throw error;
    }
    const chunks = [];
    let total = 0;
    for await (const chunk of response.body) {
      total += chunk.length;
      if (total > maxPngBytes) throw new Error('图片下载超过 64 MB。');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, total);
  }
  throw new Error('图片链接跳转次数过多。');
}

main().catch((error) => {
  if (error.url || error.partial)
    console.log(JSON.stringify({ ...error.partial, url: error.url, incomplete: true }));
  if (error.url && (error.name === 'TimeoutError' || error instanceof TypeError))
    console.error('图片下载未完成，请仅重试下载，勿重新生成。');
  else if (error.name === 'TimeoutError')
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
