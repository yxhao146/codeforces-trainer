import { createHash } from 'node:crypto';

export interface SnapshotMemento {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): Thenable<void>;
}

export interface ReliableSnapshot<T> {
  version: 1;
  savedAt: number;
  payload: T;
  checksum: string;
}

function checksum(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export class ReliableStorage<T> {
  constructor(private readonly state: SnapshotMemento, private readonly key: string) {}

  async save(payload: T, now = Date.now()): Promise<void> {
    const current = this.state.get<ReliableSnapshot<T>>(this.key);
    if (current) await this.state.update(`${this.key}.backup`, current);
    const snapshot: ReliableSnapshot<T> = { version: 1, savedAt: now, payload, checksum: checksum(payload) };
    await this.state.update(this.key, snapshot);
  }

  read(): T | undefined {
    for (const key of [this.key, `${this.key}.backup`]) {
      const snapshot = this.state.get<ReliableSnapshot<T>>(key);
      if (snapshot?.version === 1 && checksum(snapshot.payload) === snapshot.checksum) return snapshot.payload;
    }
    return undefined;
  }

  async clear(): Promise<void> {
    await this.state.update(this.key, undefined);
    await this.state.update(`${this.key}.backup`, undefined);
  }
}
