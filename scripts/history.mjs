import { readFile, readdir, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

// Reuse only creative settings. Paths, input bytes, links and execution controls
// (including count, output destination and credential source) never come from JSON.
const keys = ['prompt', 'prompt-mode', 'style', 'font', 'size', 'resolution', 'quality', 'model',
  'article-title', 'wide-mode', 'wide-text', 'square-text', 'wide-prompt', 'square-prompt'];
const outputs = ['path', 'wide', 'square', 'size', 'wideSize', 'squareSize'];

export function recordPath(output) {
  return output.slice(0, -4) + '.json';
}

export async function recordTask(values, settings, result, status, output) {
  if (values['no-history']) return;
  const fields = { ...values, model: settings.model, quality: settings.quality };
  const parameters = Object.fromEntries(keys.filter(k => typeof fields[k] === 'string').map(k => [k, fields[k]]));
  const files = {};
  for (const key of outputs) {
    if (!result?.[key]) continue;
    files[key] = ['path', 'wide', 'square'].includes(key)
      ? path.relative(path.dirname(output), result[key]) : result[key];
  }
  const record = {
    schema: 'simirouter-image-gen/1', createdAt: new Date().toISOString(),
    status, parameters, files, referenceCount: values.image.length,
    reusedSide: values['reuse-wide'] ? 'wide' : values['reuse-square'] ? 'square' : undefined,
    editedSide: values['edit-wide'] ? 'wide' : values['edit-square'] ? 'square' : undefined,
    roles: values['image-role'],
  };
  const target = recordPath(output);
  const data = JSON.stringify(record, null, 2) + '\n';
  const save = file => writeFile(file, data, { flag: 'wx', mode: 0o600 });
  try {
    try {
      await save(target);
      return target;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const alternate = recordPath(output).slice(0, -5) + '-' + randomUUID() + '.json';
      await save(alternate);
      return alternate;
    }
  } catch {
    console.error('[历史] 生成记录写入失败，已保存的图片不受影响。');
  }
}

async function readRecord(file) {
  if ((await stat(file)).size > 1024 * 1024) throw new Error('历史记录过大。');
  const record = JSON.parse(await readFile(file, 'utf8'));
  if (record?.schema !== 'simirouter-image-gen/1' || !record.parameters ||
      !Number.isSafeInteger(record.referenceCount) || record.referenceCount < 0)
    throw new Error('无效的生图记录。');
  return record;
}

export async function inheritSettings(values, file) {
  const record = await readRecord(file);
  const prior = record.parameters;
  const inputs = values.image.length;
  const explicitSize = values.size !== undefined;
  const wasCover = prior.size === 'wechat';
  const isCover = explicitSize ? /^(wechat|公众号双封面)$/i.test(values.size.trim()) : wasCover;
  if (wasCover && isCover && !values['reuse-wide'] && !values['reuse-square'] &&
      (record.reusedSide || record.status === 'incomplete' || record.status === 'download-failed') &&
      !values['new-pair'])
    throw new Error('历史中有单侧复用或未完成的封面。请显式指定 --reuse-wide 或 --reuse-square，确需整套重新生成时才传 --new-pair。');
  if (!inputs && record.referenceCount && !values['edit-wide'] && !values['edit-square'])
    throw new Error('此记录使用了参考图，请用 --image 重新指定，避免误传文件。');
  if (!values['image-role'] && inputs && record.referenceCount === inputs &&
      Array.isArray(record.roles) && record.roles.length === inputs &&
      record.roles.every(role => typeof role === 'string')) values['image-role'] = record.roles;
  const overrideTier = values.resolution !== undefined;
  const changedMode = values['wide-mode'] !== undefined;
  const editing = values['edit-wide'] ? 'wide' : values['edit-square'] ? 'square' : null;
  if (editing && !inputs && record.referenceCount)
    console.error('[历史] 仅使用本次指定的两张封面，未加载原有的用户参考图。');
  for (const key of keys) {
    if (values[key] !== undefined || typeof prior[key] !== 'string') continue;
    if (key === 'resolution' && explicitSize && (!isCover || !wasCover)) continue;
    if (!isCover && /^(wide-|square-|article-title)/.test(key)) continue;
    if (isCover && key === 'prompt-mode') continue;
    if (key === 'size' && overrideTier && !/[:：]|^wechat$|^公众号双封面$/i.test(prior[key])) continue;
    if (/^wide-/.test(key) && values['reuse-wide'] || /^square-/.test(key) && values['reuse-square']) continue;
    if (key === 'wide-mode' && values['wide-text'] !== undefined) continue;
    if (key === 'wide-text' && changedMode) continue;
    if (key === editing + '-text') values.inheritedText = true;
    values[key] = prior[key];
  }
  if (prior.size === 'wechat') {
    values.retained = {};
    for (const key of keys) {
      if (typeof prior[key] !== 'string') continue;
      if ((values['reuse-wide'] && /^wide-/.test(key)) || (values['reuse-square'] && /^square-/.test(key)))
        values.retained[key] = prior[key];
    }
  }
  return record;
}

export async function listHistory(root = path.resolve('history')) {
  const items = [];
  async function visit(dir, depth) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory() && depth < 2) await visit(file, depth + 1);
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      try {
        const { createdAt, status, parameters, files } = await readRecord(file);
        const title = parameters['article-title'] ?? parameters.prompt ?? parameters['wide-prompt'] ?? '';
        items.push({ file, createdAt, status, title: title.slice(0, 80), files });
      } catch { /* Skip unrelated JSON and incomplete writes. */ }
    }
  }
  try { await visit(root, 0); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}
