import { access, constants, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { PNG } from './vendor/pngjs.cjs';
import { decodePng, historyPath } from './png.mjs';
import { recordTask } from './history.mjs';
import { reserveOutputs, saveGenerated } from './outputs.mjs';
import { referenceRoles, typography, visualStyle } from './styles.mjs';

// Request multiples of 16, then trim the wide cover to approximately 2.35:1.
function coverPanels(resolution) {
  const tiers = {
    '1k': [1024, 448, 436, 1024],
    '2k': [2048, 880, 872, 2048],
    '4k': [3840, 1648, 1634, 2160],
  };
  if (!Object.hasOwn(tiers, resolution))
    throw new Error('公众号双封面可选 1k、2k 或 4k，默认 2k。');
  const [width, requestHeight, height, side] = tiers[resolution];
  return {
    wide: { width, height, request: width + 'x' + requestHeight, label: '横版宽图', layout: '2.35:1 横向构图' },
    square: { width: side, height: side, request: side + 'x' + side, label: '方图', layout: '1:1 方形构图' },
  };
}

function coverText(values) {
  for (const key of ['article-title', 'wide-text', 'square-text', 'reuse-wide', 'reuse-square']) {
    if (values[key] !== undefined && !values[key].trim())
      throw new Error('--' + key + ' 不能为空。');
  }
  for (const side of ['wide', 'square']) {
    const edit = values['edit-' + side];
    const other = side === 'wide' ? 'square' : 'wide';
    if (edit !== undefined && (!edit.trim() || !values['reuse-' + other] || values['reuse-' + side]))
      throw new Error('--edit-' + side + ' 需要原图及 --reuse-' + other + '，每次仅编辑一侧。');
    if (!values['reuse-' + side]) continue;
    const conflicts = [side + '-prompt', side + '-text'];
    if (side === 'wide') conflicts.push('wide-mode');
    for (const key of conflicts) {
      if (values[key] !== undefined)
        throw new Error('--reuse-' + side + ' 不能与 --' + key + ' 同时使用。');
    }
  }
  const article = values['article-title']?.trim();
  const mode = values['wide-mode']?.trim().toLowerCase();
  const wide = values['wide-text']?.trim();
  if (mode !== undefined && !['visual', 'short', 'full'].includes(mode))
    throw new Error('--wide-mode 可选 visual、short 或 full。');
  if (mode === 'visual' && wide)
    throw new Error('--wide-mode visual 不能与 --wide-text 同时使用。');
  if (mode === 'full' && !article && !wide)
    throw new Error('完整标题需要 --article-title 或 --wide-text。');
  if (mode === 'full' && article && wide && article !== wide)
    throw new Error('--wide-mode full 下 --wide-text 须与 --article-title 一致。');
  return {
    article, mode,
    wide: wide ?? (mode === 'full' ? article : undefined),
    square: values['square-text']?.trim(),
  };
}

function lettering(side, text, description) {
  if (text[side])
    return '本图只写以下文字，保留原字和标点，可按构图分行，不加引号或其他文字：' + text[side];
  if (side === 'wide' && text.mode === 'short')
    return '根据文章主题提炼一个 4～8 字的简体中文短标题，只排这个短标题，不加其他文字。';
  // Older calls may specify exact lettering inside the per-panel description.
  if (description && !(side === 'wide' && text.mode === 'visual'))
    return '本图默认无文字。仅当本图的独立要求明确指定上字时，逐字照写，不自行添加标题。';
  return side === 'wide'
    ? '宽图采用无文字构图，用主体、动作与环境铺满画面，不预留标题区，不添加任何文字。'
    : '方图采用无文字构图，不添加任何文字。';
}

function titleDesign(side, text, font) {
  const short = side === 'wide' && text.mode === 'short';
  if (!text[side] && !short) return '';
  const four = side === 'square' && /^\p{Script=Han}{4}$/u.test(text.square);
  return [
    '标题设计（以用户明确的字体和布局要求为先）：' + (typography(font) || typography('杂志标题')),
    four && '四字按词义分组，保持自然阅读顺序。未指定布局时，让关键词稍大，另一组轻一些，行首自然错落，' +
      '用留白平衡画面，避免四个等大的字挤成方格。保持缩略图清晰可读。',
  ].filter(Boolean).join('\n');
}

function brief(values, side, hasStyleImage, panels, text) {
  const panel = panels[side];
  const editing = Boolean(values['edit-' + side]);
  const description = values[side + '-prompt']?.trim();
  const theme = values.prompt?.trim();
  const style = visualStyle(values.style);
  if (!description && !theme && !text.article && !text[side])
    throw new Error('请提供 --' + side + '-prompt、共同主题 --prompt 或文章标题 --article-title。');
  return [
    '创作一张微信公众号' + panel.label + '，' + panel.layout + '。只画一幅完整画面，不拼图、无分隔线，主体和文字留出边缘安全区。',
    text.article && text.article !== text[side] && '文章标题仅供理解主题，不直接排印：' + text.article,
    theme && '共同主题与要求：' + theme,
    style && '统一视觉风格：' + style,
    editing && '第一张参考图为待编辑原图，仅执行本次指定的修改。保留未指定修改的构图、主体、字形、排版和细节。第二张仅作同系列风格参考，不照搬第二张的文字、主体或布局。本次明确修改的要求优先。',
    hasStyleImage && !editing && '第一张参考图是同系列已完成的封面。严格匹配其色板、光线、材质、笔触和渲染方式。' +
      '按本图要求独立构图，不照搬参考图的文字、排版或未要求的主体。若有其他参考图，按其原顺序使用。',
    referenceRoles(values, Number(hasStyleImage) + Number(editing)),
    description && '本图的独立要求（主体、布局和禁用项）：' + description,
    editing && values.inheritedText
      ? '原稿文案仅供识别：' + text[side] + '。若本次要求改字或删字，以新要求为准；否则保留原文与标点。'
      : editing && !text[side] && !(side === 'wide' && text.mode)
        ? '除非明确要求更改文字，保留第一张图已有的文字和标点，不额外加字。'
        : lettering(side, text, description),
    titleDesign(side, text, values.font),
    '不添加签名、水印或额外标签。',
  ].filter(Boolean).join('\n');
}

// Center crop at native resolution. If a channel returns fewer pixels than
// requested, keep the available detail and report the actual dimensions.
function crop(src, panel) {
  const ratio = panel.width === panel.height ? 1 : 2.35;
  let { width, height } = panel;
  if (src.width < width || src.height < height) {
    width = Math.max(1, Math.min(src.width, Math.round(src.height * ratio)));
    height = Math.max(1, Math.min(src.height, Math.round(width / ratio)));
    console.error('[公众号] ' + panel.label + '小于请求尺寸，按实际像素保存，不放大。');
  }
  if (width === src.width && height === src.height) return src;
  const left = Math.floor((src.width - width) / 2);
  const top = Math.floor((src.height - height) / 2);
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    const offset = ((top + y) * src.width + left) * 4;
    src.data.copy(data, y * width * 4, offset, offset + width * 4);
  }
  return { width, height, data };
}

// Area averaging includes every source pixel when reducing a panel for the
// composite. The standalone files remain at their original cover resolution.
function downsample(src, width, height) {
  if (width === src.width && height === src.height) return src;
  const data = Buffer.alloc(width * height * 4);
  const dx = src.width / width;
  const dy = src.height / height;
  const sums = new Float64Array(4);
  for (let y = 0; y < height; y++) {
    const top = y * dy;
    const bottom = Math.min(src.height, (y + 1) * dy);
    for (let x = 0; x < width; x++) {
      const left = x * dx;
      const right = Math.min(src.width, (x + 1) * dx);
      sums.fill(0);
      for (let sy = Math.floor(top); sy < bottom; sy++) {
        const wy = Math.min(sy + 1, bottom) - Math.max(sy, top);
        for (let sx = Math.floor(left); sx < right; sx++) {
          const weight = wy * (Math.min(sx + 1, right) - Math.max(sx, left));
          const offset = (sy * src.width + sx) * 4;
          // Transparent RGB must not bleed into neighbouring visible pixels.
          const opacity = weight * src.data[offset + 3];
          for (let c = 0; c < 3; c++) sums[c] += opacity * src.data[offset + c];
          sums[3] += opacity;
        }
      }
      const target = (y * width + x) * 4;
      if (sums[3]) {
        for (let c = 0; c < 3; c++) data[target + c] = Math.round(sums[c] / sums[3]);
        data[target + 3] = Math.round(sums[3] / (dx * dy));
      }
    }
  }
  return { width, height, data };
}

function combine(wide, square) {
  const height = Math.min(wide.height, square.height);
  const left = downsample(wide, Math.round(wide.width * height / wide.height), height);
  const right = downsample(square, height, height);
  const width = left.width + right.width;
  const data = Buffer.alloc(width * height * 4);
  for (let row = 0; row < height; row++) {
    const offset = row * width * 4;
    const a = left.width * 4;
    const b = right.width * 4;
    left.data.copy(data, offset, row * a, (row + 1) * a);
    right.data.copy(data, offset + a, row * b, (row + 1) * b);
  }
  return { width, height, data };
}

function outputPaths(values) {
  if (values.out && values['out-dir']) throw new Error('请只指定 --out 或 --out-dir。');
  const output = values.out && path.resolve(values.out);
  if (output && path.extname(output).toLowerCase() !== '.png')
    throw new Error('请为合成图指定 .png 输出路径。');
  const dir = output ? path.dirname(output)
    : values['out-dir'] ? path.resolve(values['out-dir']) : historyPath('wechat-cover');
  const prefix = output ? path.basename(output, path.extname(output)) : 'cover';
  const paths = {
    wide: path.join(dir, prefix + '-wide.png'),
    square: path.join(dir, prefix + '-square.png'),
    combined: output || path.join(dir, 'cover-combined.png'),
  };
  return paths;
}

async function readPanel(file, side, panel) {
  const bytes = await readFile(file);
  const png = decodePng(bytes);
  if (Math.abs(png.width / png.height - panel.width / panel.height) > 0.03)
    throw new Error('请为 --reuse-' + side + ' 提供同一版式的' + panel.label + '。');
  return { bytes, png };
}

export async function prepareCover(values) {
  const panels = coverPanels(values.resolution?.trim().toLowerCase() ?? '2k');
  const text = coverText(values);
  const order = values['reuse-square'] ? ['square', 'wide'] : ['wide', 'square'];
  const edited = order[1];
  const input = values['edit-' + edited];
  const original = input ? (await readPanel(input, edited, panels[edited])).bytes : undefined;
  const reused = {};
  for (const side of order) {
    const file = values['reuse-' + side];
    if (file) reused[side] = await readPanel(file, side, panels[side]);
  }
  return { panels, order, original, reused, text };
}

export async function wechatCover(values, generate, settings, reservedPaths, prepared) {
  const { panels, order, original, reused, text } = prepared ?? await prepareCover(values);
  const offline = Boolean(values['reuse-wide'] && values['reuse-square']);
  const prompts = {};
  for (const side of order) {
    if (!values['reuse-' + side])
      prompts[side] = brief(values, side, side === order[1], panels, text);
  }
  const paths = reservedPaths ?? outputPaths(values);
  if (values['dry-run'] || values['plan-only']) {
    const requests = [];
    for (const side of order) {
      const reuse = values['reuse-' + side];
      if (reuse) {
        if (offline) paths[side] = path.resolve(reuse);
      } else {
        const referenceCount = values.image.length + Number(side === order[1]) + Number(Boolean(original));
        requests.push({ side, size: panels[side].request, editing: Boolean(original), prompt: prompts[side], referenceCount,
          endpoint: referenceCount ? 'edits' : 'generations' });
      }
    }
    return { requests, outputs: paths };
  }
  const dir = path.dirname(paths.combined);
  await mkdir(dir, { recursive: true });
  await access(dir, constants.W_OK);
  const release = reservedPaths ? null : await reserveOutputs(offline ? [paths.combined] : Object.values(paths));
  const images = {};
  const result = {};
  const inputs = { ...values, ...values.retained, size: 'wechat', resolution: values.resolution ?? '2k' };
  let styleImage;
  let requested = false;
  try {
    for (const side of order) {
      const reuse = values['reuse-' + side];
      const panel = panels[side];
      let bytes;
      if (reuse) {
        const input = reused[side];
        bytes = input.bytes;
        images[side] = input.png;
      } else {
        requested = true;
        const source = await generate(prompts[side], panel.request, styleImage, original);
        if (source.url) result[side + 'Url'] = source.url;
        images[side] = crop(source.png, panel);
        bytes = images[side] === source.png ? source.bytes : PNG.sync.write(images[side]);
      }
      // Save before the next billed request, so a partial run can be resumed.
      result[side] = offline ? path.resolve(reuse) : await saveGenerated(paths[side], bytes);
      result[side + 'Size'] = images[side].width + 'x' + images[side].height;
      if (!offline) console.error('[公众号] 已保存' + panel.label + ' ' + result[side]);
      styleImage = bytes;
    }
    const combined = combine(images.wide, images.square);
    const saved = await saveGenerated(paths.combined, PNG.sync.write(combined));
    const completed = { path: saved, size: combined.width + 'x' + combined.height, ...result };
    if (requested) completed.history = await recordTask(inputs, settings, completed, 'completed', saved);
    return completed;
  } catch (error) {
    if (requested) await recordTask(inputs, settings, result, error.url ? 'download-failed' : 'incomplete', paths.combined);
    if (Object.keys(result).length) error.partial = result;
    throw error;
  } finally {
    await release?.();
  }
}
