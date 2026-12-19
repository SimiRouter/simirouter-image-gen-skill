import { randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { savePng } from './png.mjs';

export async function reserveOutputs(paths) {
  const locks = [];
  const release = async () => {
    while (locks.length) {
      const lock = locks.pop();
      try {
        await rmdir(lock);
      } catch (error) {
        if (error.code !== 'ENOENT') console.error('[SimiRouter] 无法清理输出预留 ' + lock);
      }
    }
  };
  try {
    for (const output of paths) {
      const lock = output + '.simirouter-lock';
      try {
        // A lock may outlive a crashed process. Never reclaim it by age.
        await mkdir(lock, { mode: 0o700 });
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        throw new Error('输出位置已有预留，请换一个输出文件名或目录。', { cause: error });
      }
      locks.push(lock);
    }
    for (const output of paths) {
      try {
        await lstat(output);
        throw new Error('输出文件已存在，请换一个输出文件名或目录。');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    return release;
  } catch (error) {
    await release();
    throw error;
  }
}

export async function saveGenerated(output, bytes) {
  const destination = path.resolve(output);
  try {
    await savePng(destination, bytes);
    return destination;
  } catch (originalError) {
    const name = 'recovered-' + randomUUID() + '.png';
    let recovered;
    try {
      const history = path.resolve('history');
      await mkdir(history, { recursive: true, mode: 0o700 });
      recovered = path.join(history, name);
      await savePng(recovered, bytes);
    } catch {
      const temporary = await mkdtemp(path.resolve(tmpdir(), 'simirouter-recovery-'));
      recovered = path.join(temporary, name);
      try {
        await savePng(recovered, bytes);
      } catch (error) {
        await rmdir(temporary).catch(() => {});
        throw new Error('图片已生成，但原路径和备用路径都无法保存。', {
          cause: new AggregateError([originalError, error]),
        });
      }
    }
    console.error('[SimiRouter] 原路径无法保存，图片已保存到 ' + recovered);
    return recovered;
  }
}
