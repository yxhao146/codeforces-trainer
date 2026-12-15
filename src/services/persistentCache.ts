import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface PersistentCacheEntry<T> {
  version: 1;
  savedAt: number;
  value: T;
}

export class PersistentCache {
  constructor(private readonly directory: string) {}

  private path(name: string): string {
    if (!/^[a-z0-9.-]+$/i.test(name)) throw new Error('缓存名称无效');
    return join(this.directory, `${name}.json`);
  }

  async read<T>(name: string): Promise<PersistentCacheEntry<T> | undefined> {
    try {
      const parsed = JSON.parse(await readFile(this.path(name), 'utf8')) as PersistentCacheEntry<T>;
      return parsed.version === 1 && typeof parsed.savedAt === 'number' ? parsed : undefined;
    } catch { return undefined; }
  }

  async write<T>(name: string, value: T, now = Date.now()): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const target = this.path(name);
    const temporary = `${target}.${process.pid}.tmp`;
    const entry: PersistentCacheEntry<T> = { version: 1, savedAt: now, value };
    await writeFile(temporary, JSON.stringify(entry), 'utf8');
    await rename(temporary, target);
  }

  async freshOrStale<T>(name: string, maxAgeMs: number, loader: () => Promise<T>): Promise<{ value: T; savedAt: number; stale: boolean }> {
    const cached = await this.read<T>(name);
    if (cached && Date.now() - cached.savedAt <= maxAgeMs) return { value: cached.value, savedAt: cached.savedAt, stale: false };
    try {
      const value = await loader();
      await this.write(name, value);
      return { value, savedAt: Date.now(), stale: false };
    } catch (error) {
      if (cached) return { value: cached.value, savedAt: cached.savedAt, stale: true };
      throw error;
    }
  }
}
