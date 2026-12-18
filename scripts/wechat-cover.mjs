import { access, constants, lstat, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { PNG } from './vendor/pngjs.cjs';
import { decodePng, savePng } from './png.mjs';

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

function brief(values, side, hasStyleImage, panels) {
  const panel = panels[side];
  const description = values[side + '-prompt']?.trim();
  const theme = values.prompt?.trim();
  if (!description && !theme) throw new Error('请提供 --' + side + '-prompt 或共同主题 --prompt。');
  return [
    '创作一张微信公众号' + panel.label + '，' + panel.layout + '。只画一幅完整画面，不拼图、无分隔线，主体和文字留出边缘安全区。',
    theme && '共同主题与要求：' + theme,
    values.style?.trim() && '统一视觉风格：' + values.style.trim(),
    hasStyleImage && '第一张参考图是同系列已完成的封面。严格匹配其色板、光线、材质、笔触、字体气质和渲染方式。' +
      '按本图要求独立构图，不照搬参考图的文字、排版或未要求的主体。若有其他参考图，按其原顺序使用。',
    description && '本图的独立要求（主体、布局、文字和禁用项均以此为准）：' + description,
    '只呈现用户为本图明确指定的文字，逐字保留。未要求文字时不要添加标题、标签、签名或水印。',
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
          for (let c = 0; c < 4; c++) sums[c] += weight * src.data[offset + c];
        }
      }
      for (let c = 0; c < 4; c++)
        data[(y * width + x) * 4 + c] = Math.round(sums[c] / (dx * dy));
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

async function outputPaths(values) {
  if (values.out && values['out-dir']) throw new Error('请只指定 --out 或 --out-dir。');
  const output = values.out && path.resolve(values.out);
  if (output && path.extname(output).toLowerCase() !== '.png')
    throw new Error('请为合成图指定 .png 输出路径。');
  const dir = output ? path.dirname(output)
    : path.resolve(values['out-dir'] || 'wechat-cover-' + Date.now());
  const prefix = output ? path.basename(output, path.extname(output)) : 'cover';
  const paths = {
    wide: path.join(dir, prefix + '-wide.png'),
    square: path.join(dir, prefix + '-square.png'),
    combined: output || path.join(dir, 'cover-combined.png'),
  };
  await mkdir(dir, { recursive: true });
  await access(dir, constants.W_OK);
  for (const file of Object.values(paths)) {
    try {
      await lstat(file);
      throw new Error('输出文件已存在，请选择新的文件名或目录。');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return paths;
}

export async function wechatCover(values, generate) {
  const panels = coverPanels(values.resolution?.trim().toLowerCase() ?? '2k');
  if (values['reuse-wide'] && values['reuse-square'])
    throw new Error('只需指定一张要保留的封面。');
  const order = values['reuse-square'] ? ['square', 'wide'] : ['wide', 'square'];
  const prompts = {};
  for (const side of order) {
    if (!values['reuse-' + side]) prompts[side] = brief(values, side, side === order[1], panels);
    else if (values[side + '-prompt'] !== undefined)
      throw new Error('不能同时复用并重新描述同一张封面。');
  }
  const paths = await outputPaths(values);
  const images = {};
  const result = {};
  let styleImage;
  try {
    for (const side of order) {
      const reuse = values['reuse-' + side];
      const panel = panels[side];
      let bytes;
      if (reuse) {
        bytes = await readFile(reuse);
        const png = decodePng(bytes);
        if (Math.abs(png.width / png.height - panel.width / panel.height) > 0.03)
          throw new Error('请为 --reuse-' + side + ' 提供同一版式的' + panel.label + '。');
        images[side] = png;
      } else {
        const source = await generate(prompts[side], panel.request, styleImage);
        if (source.url) result[side + 'Url'] = source.url;
        images[side] = crop(source.png, panel);
        bytes = images[side] === source.png ? source.bytes : PNG.sync.write(images[side]);
      }
      // Save before the next billed request, so a partial run can be resumed.
      await savePng(paths[side], bytes);
      result[side] = paths[side];
      result[side + 'Size'] = images[side].width + 'x' + images[side].height;
      console.error('[公众号] 已保存' + panel.label + ' ' + paths[side]);
      styleImage = bytes;
    }
    const combined = combine(images.wide, images.square);
    await savePng(paths.combined, PNG.sync.write(combined));
    return { path: paths.combined, size: combined.width + 'x' + combined.height, ...result };
  } catch (error) {
    if (Object.keys(result).length) error.partial = result;
    throw error;
  }
}
