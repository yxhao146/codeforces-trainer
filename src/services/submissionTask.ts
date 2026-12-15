import { createHash } from 'node:crypto';
import { ProblemKey, SubmissionTask, problemId } from '../types';

export function hashSource(source: string): string {
  return createHash('sha256').update(source).digest('hex');
}

export class SubmissionTaskManager {
  private readonly active = new Map<string, Promise<unknown>>();

  constructor(private readonly read: () => SubmissionTask | undefined, private readonly write: (task: SubmissionTask | undefined) => Promise<void>) {}

  isSubmitting(key: ProblemKey): boolean {
    return this.active.has(problemId(key));
  }

  async run<T>(key: ProblemKey, operation: () => Promise<T>): Promise<T> {
    const id = problemId(key);
    if (this.active.has(id)) throw new Error(`${id} 正在提交，请勿重复操作。`);
    const promise = operation();
    this.active.set(id, promise);
    try { return await promise; }
    finally { this.active.delete(id); }
  }

  async save(task: SubmissionTask): Promise<void> {
    await this.write(task);
  }

  current(): SubmissionTask | undefined {
    return this.read();
  }

  async clear(): Promise<void> {
    await this.write(undefined);
  }
}

export function reconcileUnknownSubmission(task: SubmissionTask, knownIdsBefore: ReadonlySet<number>, observations: Array<{ id: number; creationTimeSeconds: number; sourceHash?: string }>): number | undefined {
  const candidates = observations.filter(item => !knownIdsBefore.has(item.id)
    && item.creationTimeSeconds >= task.startedAt - 15
    && item.sourceHash === task.sourceHash);
  return candidates.length === 1 ? candidates[0]!.id : undefined;
}
