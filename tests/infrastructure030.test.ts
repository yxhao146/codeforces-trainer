import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ReliableStorage } from '../src/services/reliableStorage';
import { PersistentCache } from '../src/services/persistentCache';
import { runWithTranslationFallback } from '../src/services/translationFallback';
import { mergeSubmissionIndex, solvedProblemIds, attemptedProblemIds } from '../src/services/submissionIndex';
import { reconcileUnknownSubmission, SubmissionTaskManager, hashSource } from '../src/services/submissionTask';
class MemoryState {
  values = new Map<string, unknown>();
  get<T>(key: string): T | undefined { return this.values.get(key) as T | undefined; }
  async update(key: string, value: unknown): Promise<void> { if (value === undefined) this.values.delete(key); else this.values.set(key, value); }
}
test('可靠快照在主数据损坏时恢复备份', async () => {
  const state = new MemoryState(), store = new ReliableStorage<{ value: number }>(state, 'snapshot');
  await store.save({ value: 1 }, 1); await store.save({ value: 2 }, 2);
  state.values.set('snapshot', { version: 1, savedAt: 3, payload: { value: 3 }, checksum: 'bad' });
  assert.deepEqual(store.read(), { value: 1 });
});
test('磁盘缓存在网络失败时返回带时间戳的旧值', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cf-cache-test-'));
  try {
    const cache = new PersistentCache(directory);
    const first = await cache.freshOrStale('data', 0, async () => ({ ok: true }));
    assert.equal(first.stale, false);
    const fallback = await cache.freshOrStale('data', -1, async () => { throw new Error('offline'); });
    assert.deepEqual(fallback.value, { ok: true }); assert.equal(fallback.stale, true); assert.ok(fallback.savedAt > 0);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
test('API 离线提示包含缓存来源和保存时间', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cf-api-cache-test-'));
  const nodeModule = require('node:module') as { _load: (request: string, parent: unknown, main: boolean) => unknown };
  const originalLoad = nodeModule._load;
  nodeModule._load = function(request, parent, main) {
    return request === 'vscode' ? { workspace: { getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) } } : originalLoad.call(this, request, parent, main);
  };
  try {
    const { CodeforcesApi } = require('../src/api/codeforcesApi') as typeof import('../src/api/codeforcesApi');
    const cache = new PersistentCache(directory), savedAt = Date.now() - 31 * 60_000;
    await cache.write('problemset', { problems: [], problemStatistics: [] }, savedAt);
    const api = new CodeforcesApi(cache);
    (api as unknown as { request: () => Promise<never> }).request = async () => { throw new Error('offline'); };
    await api.getProblemset();
    assert.match(api.offlineNotice, /problemset/); assert.match(api.offlineNotice, /缓存于/);
    assert.ok(api.offlineNotice.includes(new Date(savedAt).toLocaleString('zh-CN')));
  } finally { nodeModule._load = originalLoad; await rm(directory, { recursive: true, force: true }); }
});
test('翻译回退成功通知使用实际 Provider 且只通知一次', async () => {
  const notices: string[] = [];
  const result = await runWithTranslationFallback([{ id: 'a', name: 'DeepSeek' }, { id: 'b', name: 'MyMemory' }], async id => { if (id === 'a') throw new Error('bad key'); return 'ok'; }, message => notices.push(message));
  assert.equal(result, 'ok'); assert.equal(notices.length, 1); assert.match(notices[0]!, /MyMemory/); assert.doesNotMatch(notices[0]!, /undefined/);
});
test('完整提交索引跨窗口保留 AC 与全部失败类型', () => {
  const old = mergeSubmissionIndex('u', [{ id: 1, creationTimeSeconds: 1, verdict: 'OK', problem: { contestId: 1, index: 'A', name: 'A', tags: [] } }]);
  const merged = mergeSubmissionIndex('u', [{ id: 2, creationTimeSeconds: 2, verdict: 'TIME_LIMIT_EXCEEDED', problem: { contestId: 2, index: 'A', name: 'B', tags: [] } }], old);
  assert.deepEqual([...solvedProblemIds(merged)], ['1/A']); assert.deepEqual([...attemptedProblemIds(merged)], ['2/A']);
});
test('提交任务同题互斥，未知结果只在唯一哈希候选下恢复', async () => {
  const state = new MemoryState(); let taskValue: import('../src/types').SubmissionTask | undefined;
  const manager = new SubmissionTaskManager(() => taskValue, async task => { taskValue = task; });
  let release: () => void; const waiting = new Promise<void>(resolve => { release = resolve; });
  const first = manager.run({ contestId: 1, index: 'A' }, () => waiting);
  await assert.rejects(manager.run({ contestId: 1, index: 'A' }, async () => undefined), /正在提交/); release!(); await first;
  const task = { version: 1 as const, handle: 'u', key: { contestId: 1, index: 'A' }, sourceHash: hashSource('code'), language: '54', startedAt: 100, status: 'unknown' as const, knownIdsBefore: [1], updatedAt: 1 };
  assert.equal(reconcileUnknownSubmission(task, new Set([1]), [{ id: 2, creationTimeSeconds: 101, sourceHash: task.sourceHash }]), 2);
  assert.equal(reconcileUnknownSubmission(task, new Set([1]), [{ id: 2, creationTimeSeconds: 101 }, { id: 3, creationTimeSeconds: 102 }]), undefined);
});

test('比赛题目按索引排序，standings 回退只发送 contestId', async () => {
  const nodeModule = require('node:module') as { _load: (request: string, parent: unknown, main: boolean) => unknown };
  const originalLoad = nodeModule._load;
  nodeModule._load = function(request, parent, main) {
    return request === 'vscode' ? { workspace: { getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) } } : originalLoad.call(this, request, parent, main);
  };
  try {
    const { CodeforcesApi } = require('../src/api/codeforcesApi') as typeof import('../src/api/codeforcesApi');
    const api = new CodeforcesApi();
    const calls: Array<{ method: string; params: Record<string, string | number | boolean> }> = [];
    (api as unknown as { request: (method: string, params: Record<string, string | number | boolean>) => Promise<unknown> }).request = async (method, params) => {
      calls.push({ method, params });
      if (method === 'problemset.problems') return { problems: [
        { contestId: 2000, index: 'B', name: 'B', tags: [] },
        { contestId: 2000, index: 'A', name: 'A', tags: [] }
      ], problemStatistics: [] };
      throw new Error('不应请求 standings');
    };
    const problems = await api.getContestProblems(2000);
    assert.deepEqual(problems.map(problem => problem.index), ['A', 'B']);
    assert.equal(calls.some(call => call.method === 'contest.standings'), false);

    const fallback = new CodeforcesApi();
    (fallback as unknown as { request: (method: string, params: Record<string, string | number | boolean>) => Promise<unknown> }).request = async (method, params) => {
      calls.push({ method, params });
      if (method === 'problemset.problems') return { problems: [], problemStatistics: [] };
      return { problems: [{ index: 'A', name: 'Live A', tags: [] }] };
    };
    const liveProblems = await fallback.getContestProblems(2001);
    assert.equal(liveProblems[0]?.contestId, 2001);
    const standings = calls.find(call => call.method === 'contest.standings');
    assert.deepEqual(standings?.params, { contestId: 2001 });
  } finally { nodeModule._load = originalLoad; }
});

test('开赛后的强制题目刷新使用零缓存时间', async () => {
  const nodeModule = require('node:module') as { _load: (request: string, parent: unknown, main: boolean) => unknown };
  const originalLoad = nodeModule._load;
  nodeModule._load = function(request, parent, main) {
    return request === 'vscode' ? { workspace: { getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) } } : originalLoad.call(this, request, parent, main);
  };
  try {
    const { CodeforcesApi } = require('../src/api/codeforcesApi') as typeof import('../src/api/codeforcesApi');
    const api = new CodeforcesApi(), cacheTimes: Array<number | undefined> = [];
    (api as unknown as { request: (method: string, params: Record<string, string | number | boolean>, cacheMs?: number) => Promise<unknown> }).request = async (_method, _params, cacheMs) => {
      cacheTimes.push(cacheMs);
      return { contest: { id: 2000, name: 'Contest', type: 'CF', phase: 'CODING', frozen: false, durationSeconds: 7200 }, problems: [], rows: [] };
    };
    await api.getContestStandings(2000);
    await api.getContestStandings(2000);
    await api.getContestStandings(2000, true);
    assert.deepEqual(cacheTimes, [30 * 60_000, 30 * 60_000, 0]);
  } finally { nodeModule._load = originalLoad; }
});

test('实时赛况参赛者 Rating 按 500 人分批读取并去重', async () => {
  const nodeModule = require('node:module') as { _load: (request: string, parent: unknown, main: boolean) => unknown };
  const originalLoad = nodeModule._load;
  nodeModule._load = function(request, parent, main) {
    return request === 'vscode' ? { workspace: { getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) } } : originalLoad.call(this, request, parent, main);
  };
  try {
    const { CodeforcesApi } = require('../src/api/codeforcesApi') as typeof import('../src/api/codeforcesApi');
    const api = new CodeforcesApi(), sizes: number[] = [];
    (api as unknown as { request: (method: string, params: Record<string, string | number | boolean>) => Promise<unknown> }).request = async (_method, params) => {
      const handles = String(params.handles).split(',');
      sizes.push(handles.length);
      return handles.map(handle => ({ handle, rating: 1500 }));
    };
    const users = await api.getUsers([...Array.from({ length: 1200 }, (_, index) => `u${index}`), 'u0']);
    assert.deepEqual(sizes, [500, 500, 200]);
    assert.equal(users.length, 1200);
  } finally { nodeModule._load = originalLoad; }
});
