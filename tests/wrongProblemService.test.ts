import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWrongProblemList, emptyWrongProblemBook, markWrongProblem, WRONG_PROBLEM_COOLDOWN_MS } from '../src/services/wrongProblemService';
import { Problem, SubmissionIndex, SubmissionIndexEntry } from '../src/types';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2026-12-02T12:00:00').getTime();
const problem = (contestId: number): Problem & { contestId: number } => ({ contestId, index: 'A', name: `P${contestId}`, rating: 1500, tags: ['dp'] });
const entry = (id: number, contestId: number, verdict: string, creationTimeSeconds: number): SubmissionIndexEntry => ({
  id, creationTimeSeconds, verdict, problem: problem(contestId)
});
const index = (entries: SubmissionIndexEntry[], handle = 'u'): SubmissionIndex => ({ version: 1, handle, updatedAt: now, entries });

test('手动未完成幂等，重复点击不重置十天冷却', () => {
  let book = markWrongProblem(undefined, 'u', problem(1), now);
  book = markWrongProblem(book, 'u', problem(1), now + 3 * DAY);
  assert.equal(book.items['1/A']?.addedAt, now);
  assert.equal(book.items['1/A']?.lastMarkedAt, now + 3 * DAY);
  const list = buildWrongProblemList('u', undefined, book);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0]?.sources, ['manual']);
  assert.equal(list[0]?.availableAt, now + WRONG_PROBLEM_COOLDOWN_MS);
});

test('所有最终非 AC 进入错题单，TESTING 和已有 OK 的题不进入', () => {
  const submissions = index([
    entry(1, 1, 'WRONG_ANSWER', 100),
    entry(2, 2, 'TESTING', 100),
    entry(3, 3, 'COMPILATION_ERROR', 100),
    entry(4, 4, 'WRONG_ANSWER', 100),
    entry(5, 4, 'OK', 101),
    entry(6, 5, 'TIME_LIMIT_EXCEEDED', 100)
  ]);
  const list = buildWrongProblemList('u', submissions);
  assert.deepEqual(new Set(list.map(item => item.problem.contestId)), new Set([1, 3, 5]));
});

test('提交和手动来源合并取最早进入时间，后续失败不重新计时', () => {
  const firstFailureSeconds = Math.floor((now - 8 * DAY) / 1000);
  const submissions = index([
    entry(1, 1, 'WRONG_ANSWER', firstFailureSeconds),
    entry(2, 1, 'RUNTIME_ERROR', firstFailureSeconds + 2 * 86400)
  ]);
  const book = markWrongProblem(undefined, 'u', problem(1), now - DAY);
  const list = buildWrongProblemList('u', submissions, book);
  assert.deepEqual(list[0]?.sources, ['submission', 'manual']);
  assert.equal(list[0]?.addedAt, firstFailureSeconds * 1000);
  assert.equal(list[0]?.failedAttempts, 2);
  assert.equal(list[0]?.availableAt, firstFailureSeconds * 1000 + WRONG_PROBLEM_COOLDOWN_MS);
});

test('完整索引出现 OK 后，提交与手动错题都自动退出', () => {
  const submissions = index([entry(1, 1, 'WRONG_ANSWER', 100), entry(2, 1, 'OK', 101)]);
  const book = markWrongProblem(undefined, 'u', problem(1), now);
  assert.deepEqual(buildWrongProblemList('u', submissions, book), []);
});

test('错题单和手动记录按 Handle 隔离', () => {
  const book = { ...emptyWrongProblemBook('other', now), items: markWrongProblem(undefined, 'other', problem(1), now).items };
  assert.deepEqual(buildWrongProblemList('u', index([entry(1, 2, 'WRONG_ANSWER', 100)], 'other'), book), []);
});
