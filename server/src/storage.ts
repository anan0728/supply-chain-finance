import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import crypto from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// `fileURLToPath` is required here: URL.pathname corrupts Windows drive letters
// and non-ASCII workspace names.
const dataRoot = process.env.DATA_DIR ? resolve(process.cwd(), process.env.DATA_DIR) : fileURLToPath(new URL('../../data/', import.meta.url));
type StorageFolder = 'runs' | 'evals' | 'reviews' | 'cases' | 'uploads';
export function storageDirectory(folder: StorageFolder) { return join(dataRoot, folder); }
export function storageFilePath(folder: StorageFolder, id: string) { if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw Error('INVALID_STORAGE_ID'); return join(storageDirectory(folder), `${id}.json`); }
export async function writeJson(folder: 'runs' | 'evals' | 'reviews' | 'cases', id: string, value: unknown) {
  const target = storageFilePath(folder, id); await mkdir(dirname(target), { recursive: true });
  const temp = `${target}.${crypto.randomUUID()}.tmp`; await writeFile(temp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  // Windows 文件读取/杀毒扫描可能短暂持有目标句柄；保留旧快照，仅重试原子替换。
  for (let attempt = 0; ; attempt++) {
    try { await rename(temp, target); return; }
    catch (cause) {
      if (attempt >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes((cause as NodeJS.ErrnoException).code ?? '')) throw cause;
      await new Promise(resolve => setTimeout(resolve, 20 * 2 ** attempt));
    }
  }
}
export async function readJson<T>(folder: 'runs' | 'evals' | 'reviews' | 'cases', id: string): Promise<T | undefined> { try { return JSON.parse(await readFile(storageFilePath(folder, id), 'utf8')) as T; } catch (error: unknown) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; } }
