import test from 'node:test';
import assert from 'node:assert/strict';
import { generateRecommendations, recommendationHistoryForHandle, recordRecommendationHistory } from '../src/services/recommendationService';
import { WRONG_PROBLEM_COOLDOWN_MS } from '../src/services/wrongProblemService';
import { AbilityProfile, Problem, Submission, WrongProblemListItem } from '../src/types';

const problem = (contestId: number, rating: number, tags: string[] = ['dp']): Problem => ({ contestId, index: 'A', name: `P${contestId}`, rating, tags });
const accepted = (contestId: number): Submission => ({ id: contestId, contestId, creationTimeSeconds: 1, verdict: 'OK', problem: problem(contestId, 1200) });
const wrong = (contestId: number, addedAt: number): WrongProblemListItem => ({
  problem: problem(contestId, 1300), sources: ['manual'], addedAt, lastFailedAt: addedAt,
  availableAt: addedAt + WRONG_PROBLEM_COOLDOWN_MS, failedAttempts: 0
});

test('推荐恰好五题且排除已 AC 和重复题', () => {
  const problems = Array.from({ length: 8 }, (_, index) => problem(100 + index, 1300));
  problems.push({ ...problems[0]! });
  const result = generateRecommendations('user', 1200, problems, [accepted(100)], undefined, { random: () => 0.5 });
  assert.equal(result.items.length, 5);
  assert.equal(new Set(result.items.map(item => item.problem.contestId)).size, 5);
  assert.equal(result.items.some(item => item.problem.contestId === 100), false);
});

test('连续刷新优先新题，候选不足时回补最久未推荐题', () => {
  const problems = Array.from({ length: 12 }, (_, index) => problem(150 + index, 1300));
  const first = generateRecommendations('user', 1200, problems, [], undefined, { now: 100 });
  let history = recordRecommendationHistory(undefined, 'user', first.items, 100);
  const second = generateRecommendations('user', 1200, problems, [], undefined, {
    now: 200, recommendationHistory: recommendationHistoryForHandle(history, 'user')
  });
  const firstIds = new Set(first.items.map(item => item.problem.contestId));
  const secondIds = new Set(second.items.map(item => item.problem.contestId));
  assert.equal(second.items.length, 5);
  assert.equal(second.items.some(item => firstIds.has(item.problem.contestId)), false);

  history = recordRecommendationHistory(history, 'user', second.items, 200);
  const third = generateRecommendations('user', 1200, problems, [], undefined, {
    now: 300, recommendationHistory: recommendationHistoryForHandle(history, 'user')
  });
  assert.equal(third.items.length, 5);
  assert.equal(third.items.filter(item => !firstIds.has(item.problem.contestId) && !secondIds.has(item.problem.contestId)).length, 2);
  assert.equal(third.items.filter(item => firstIds.has(item.problem.contestId)).length, 3);
  assert.equal(third.items.some(item => secondIds.has(item.problem.contestId)), false);
});

test('推荐历史按用户隔离且记录时不修改旧快照', () => {
  const initial = generateRecommendations('user', 1200, [problem(250, 1300)], [], undefined, { count: 1 });
  const history = recordRecommendationHistory(undefined, 'user', initial.items, 100);
  const updated = recordRecommendationHistory(history, 'other', initial.items, 200);
  assert.deepEqual(recommendationHistoryForHandle(history, 'other'), {});
  assert.deepEqual(recommendationHistoryForHandle(updated, 'user'), {});
  assert.equal(recommendationHistoryForHandle(history, 'user')['250/A'], 100);
  assert.equal(recommendationHistoryForHandle(updated, 'other')['250/A'], 200);
});

test('薄弱标签会在推荐理由中出现', () => {
  const profile: AbilityProfile = {
    version: 3,
    handle: 'user',
    generatedAt: 1,
    rating: 900,
    problemCount: 3,
    stats: [{
      tag: 'dp', rating: 900, accepted: 0, attempted: 3, wrong: 5,
      effectiveProblems: 3, lastChange: -20, weight: 1, contribution: 900, confidence: 3 / 8
    }],
    recentEvents: []
  };
  const result = generateRecommendations('user', 1200, [problem(200, 1300, ['dp'])], [], profile, { random: () => 0 });
  assert.match(result.items[0]?.reason ?? '', /dp/);
  assert.equal(result.rating, 1200);
});

test('候选不足时如实返回少于五题', () => {
  const result = generateRecommendations('user', 1200, [problem(200, 1300)], [], undefined, { random: () => 0 });
  assert.equal(result.items.length, 1);
});

test('自定义 Rating 偏移严格限制推荐范围', () => {
  const problems = [1100, 1199, 1200, 1450, 1500, 1501, 1700].map((rating, index) => problem(300 + index, rating));
  const result = generateRecommendations('user', 1200, problems, [], undefined, {
    random: () => 0,
    ratingLowerOffset: 0,
    ratingUpperOffset: 300
  });
  assert.deepEqual(result.items.map(item => item.problem.rating).sort((a, b) => a! - b!), [1200, 1450, 1500]);
});

test('Rating 下限偏移大于上限时给出明确错误', () => {
  assert.throws(
    () => generateRecommendations('user', 1200, [problem(400, 1300)], [], undefined, { ratingLowerOffset: 300, ratingUpperOffset: -100 }),
    /下限偏移不能大于上限偏移/
  );
});

test('错题在十天前被硬过滤，刚好满十天即可推荐', () => {
  const now = new Date('2026-12-02T12:00:00').getTime();
  const problems = [problem(500, 1300), problem(501, 1300), problem(502, 1300)];
  const wrongProblems = [wrong(500, now - WRONG_PROBLEM_COOLDOWN_MS + 1), wrong(501, now - WRONG_PROBLEM_COOLDOWN_MS)];
  const result = generateRecommendations('user', 1200, problems, [], undefined, { wrongProblems, now, count: 5 });
  assert.deepEqual(new Set(result.items.map(item => item.problem.contestId)), new Set([501, 502]));
  assert.match(result.items.find(item => item.problem.contestId === 501)?.reason ?? '', /错题单冷却结束/);
});

test('单题替换使用同一冷却过滤，到期后才返回该错题', () => {
  const now = new Date('2026-12-02T12:00:00').getTime();
  const problems = [problem(600, 1300)], wrongProblems = [wrong(600, now - DAY)];
  const cooling = generateRecommendations('user', 1200, problems, [], undefined, { wrongProblems, now, count: 1 });
  assert.equal(cooling.items.length, 0);
  const available = generateRecommendations('user', 1200, problems, [], undefined, {
    wrongProblems, now: now + 9 * DAY, count: 1, excludedIds: new Set(['999/A'])
  });
  assert.equal(available.items[0]?.problem.contestId, 600);
});
const DAY = 24 * 60 * 60 * 1000;
