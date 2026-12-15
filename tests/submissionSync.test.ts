import test from 'node:test';
import assert from 'node:assert/strict';
import { createOfficialVirtualContest, createVirtualContest, syncVirtualContestAccepted } from '../src/services/virtualContest';
import { hashSource } from '../src/services/submissionTask';
import type { Contest, Problem, ProblemDocument, Submission, SubmissionTask, VirtualContest } from '../src/types';

const now = 1_700_000_000_000;
const problem = (contestId: number, index = 'A'): Problem => ({ contestId, index, name: `${contestId}${index}`, rating: 1200, tags: [] });
const cfContest: Contest = { id: 2000, name: 'Round', type: 'ICPC', phase: 'FINISHED', frozen: false, durationSeconds: 7200, startTimeSeconds: 1000 };
const submission = (id: number, contestId: number, index: string, verdict: string, offsetSeconds: number, participantType: string): Submission => ({
  id, contestId, creationTimeSeconds: now / 1000 + offsetSeconds, problem: problem(contestId, index), verdict,
  programmingLanguage: 'GNU C++20', author: { participantType, members: [{ handle: 'me' }] }
});

class MemoryState {
  values = new Map<string, unknown>();
  get<T>(key: string): T | undefined { return this.values.get(key) as T | undefined; }
  async update(key: string, value: unknown): Promise<void> { if (value === undefined) this.values.delete(key); else this.values.set(key, value); }
}

async function withVscode<T>(vscode: unknown, load: () => T): Promise<T> {
  const nodeModule = require('node:module') as { _load: (request: string, parent: unknown, main: boolean) => unknown };
  const originalLoad = nodeModule._load;
  nodeModule._load = function(name, parent, main) { return name === 'vscode' ? vscode : originalLoad.call(this, name, parent, main); };
  try { return load(); }
  finally { nodeModule._load = originalLoad; }
}

const vscodeMock = () => ({
  workspace: { getConfiguration: () => ({ get: (key: string, fallback: unknown) => key === 'handle' ? 'me' : key === 'submissionLimit' ? 100 : key === 'language' ? '54' : fallback }) },
  window: {
    showInformationMessage: async () => undefined,
    showWarningMessage: async () => undefined,
    withProgress: async (_options: unknown, operation: (progress: { report: () => void }, token: { isCancellationRequested: boolean; onCancellationRequested: () => void }) => unknown) => operation({ report: () => undefined }, { isCancellationRequested: false, onCancellationRequested: () => undefined })
  },
  commands: { executeCommand: async () => undefined },
  env: { openExternal: async () => undefined },
  ProgressLocation: { Notification: 15 }
});

test('网页虚拟赛 AC 自动完成，历史 AC 和练习提交不计入', () => {
  const contest = createOfficialVirtualContest('me', cfContest, [problem(2000), problem(2000, 'B')], now);
  const submissions = [
    submission(1, 2000, 'A', 'OK', -60, 'VIRTUAL'),
    submission(2, 2000, 'B', 'OK', 60, 'PRACTICE'),
    submission(3, 2000, 'A', 'OK', 120, 'VIRTUAL')
  ];
  const synced = syncVirtualContestAccepted(contest, submissions);
  assert.deepEqual(synced.completedIds, ['2000/A']);
  assert.deepEqual(synced.unlockedIds, ['2000/A', '2000/B']);
  assert.equal(syncVirtualContestAccepted(synced, submissions), synced);
});

test('训练模拟赛 AC 自动完成并解锁下一题', () => {
  const contest = createVirtualContest('me', [problem(1), problem(2)], 120, now);
  const synced = syncVirtualContestAccepted(contest, [submission(1, 1, 'A', 'OK', 300, 'PRACTICE')]);
  assert.deepEqual(synced.completedIds, ['1/A']);
  assert.deepEqual(synced.unlockedIds, ['1/A', '2/A']);
});

test('未知提交任务从唯一 API 记录恢复并同步比赛 AC', async t => {
  const vscode = vscodeMock();
  const { StorageService } = await withVscode(vscode, () => require('../src/services/storageService') as typeof import('../src/services/storageService'));
  const { SubmissionService } = await withVscode(vscode, () => require('../src/services/submissionService') as typeof import('../src/services/submissionService'));
  const storage = new StorageService(new MemoryState() as never);
  const contest: VirtualContest = createOfficialVirtualContest('me', cfContest, [problem(2000)], now);
  await storage.saveVirtualContest(contest);
  const task: SubmissionTask = {
    version: 1, handle: 'me', key: { contestId: 2000, index: 'A' }, sourceHash: hashSource('code'), language: '54',
    startedAt: now / 1000 + 10, status: 'unknown', knownIdsBefore: [], updatedAt: now
  };
  await storage.saveSubmissionTask(task);
  const context = { subscriptions: [] as unknown[], secrets: { get: async () => 'cookie' } };
  const service = new SubmissionService(context as never, {} as never, {} as never, storage);
  t.after(() => service.dispose());
  await service.syncSubmissions([submission(99, 2000, 'A', 'OK', 120, 'VIRTUAL')]);
  assert.equal(storage.getSubmissionTask()?.status, 'finished');
  assert.equal(storage.getSubmissionTask()?.submissionId, 99);
  assert.deepEqual(storage.getVirtualContest()?.completedIds, ['2000/A']);
});

test('缓存题面进入比赛时更新为 contest 通道', async () => {
  const vscode = vscodeMock();
  const { ProblemService } = await withVscode(vscode, () => require('../src/services/problemService') as typeof import('../src/services/problemService'));
  const key = { contestId: 2000, index: 'A' };
  const cached: ProblemDocument = { key, problem: problem(2000), originalHtml: '<p>Statement</p>', area: 'problemset' };
  let saved: ProblemDocument | undefined;
  const storage = { getDocument: () => cached, saveDocument: async (document: ProblemDocument) => { saved = document; } };
  const service = new ProblemService({} as never, {} as never, storage as never, { get: async () => undefined } as never);
  const result = await service.loadDocument(key, 'contest');
  assert.equal(result.area, 'contest');
  assert.equal(saved?.area, 'contest');
});

test('旧缓存中的压平 MathJax 预览会自动重新获取并废弃旧译文', async () => {
  const vscode = vscodeMock();
  const { ProblemService } = await withVscode(vscode, () => require('../src/services/problemService') as typeof import('../src/services/problemService'));
  const key = { contestId: 2293, index: 'B' };
  const cached: ProblemDocument = {
    key, problem: problem(2293, 'B'), area: 'contest',
    originalHtml: '<p><span class="tex-span"><span class="MJXp-msubsup">ai</span></span></p>',
    translatedHtml: '<p><span class="tex-span"><span class="MJXp-msubsup">ai</span></span></p>',
    translatedTarget: 'zh-CN', translatedProvider: 'deepseek'
  };
  let saved: ProblemDocument | undefined;
  let requests = 0;
  const storage = { getDocument: () => cached, saveDocument: async (document: ProblemDocument) => { saved = document; } };
  const website = { getStatement: async () => {
    requests += 1;
    return '<p><span class="tex-span">a<sub>i</sub> ≤ 2<sup>61</sup>-1</span></p>';
  } };
  const service = new ProblemService({} as never, website as never, storage as never, { get: async () => undefined } as never);
  const result = await service.loadDocument(key, 'contest');

  assert.equal(requests, 1);
  assert.match(result.originalHtml, /a<sub>i<\/sub> ≤ 2<sup>61<\/sup>-1/);
  assert.equal(result.translatedHtml, undefined);
  assert.equal(result.translatedProvider, undefined);
  assert.equal(saved, result);
});
