import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateAbilityProfile } from '../src/services/abilityProfile';
import { buildRatingHistory, calculateRatingProfile, ratingTagWeights } from '../src/services/abilityRating';
import { Submission } from '../src/types';

const submission = (
  id: number,
  verdict: string,
  tags: string[] = ['dp'],
  rating: number | undefined = 1200,
  contestId = 100,
  index = 'A',
  creationTimeSeconds = id
): Submission => ({
  id,
  contestId,
  creationTimeSeconds,
  verdict,
  problem: { contestId, index, name: `Test ${contestId}${index}`, rating, tags }
});

const closeTo = (actual: number, expected: number, epsilon = 1e-8): void => {
  assert.ok(Math.abs(actual - expected) < epsilon, `${actual} ≠ ${expected}`);
};

test('新标签从当前题 Rating 独立冷启动，同分零 WA AC 增加 32 Rating', () => {
  const profile = calculateAbilityProfile('user', [submission(1, 'OK')], 123);
  assert.equal(profile.generatedAt, 123);
  assert.equal(profile.version, 4);
  assert.equal(profile.stats[0]?.tag, 'dp');
  closeTo(profile.stats[0]!.rating, 1232);
  assert.equal(profile.stats[0]?.accepted, 1);
  closeTo(profile.rating!, 1232);
  closeTo(profile.stats[0]!.weight, 1);
  closeTo(profile.stats[0]!.contribution, 1232);
});

test('低 Rating 题未 AC 可从题目难度独立降分，不被 CF Rating 或 1200 托底', () => {
  const profile = calculateAbilityProfile('user', [submission(1, 'WRONG_ANSWER', ['dp'], 800)], 1);
  closeTo(profile.stats[0]!.rating, 764.8);
  closeTo(profile.rating!, 764.8);
  assert.ok(profile.rating! < 800);
});

test('同一题两次 WA 后 AC 只结算一次且重复 AC 不刷分', () => {
  const records = [
    submission(1, 'WRONG_ANSWER', ['math']),
    submission(2, 'WRONG_ANSWER', ['math']),
    submission(3, 'OK', ['math']),
    submission(4, 'OK', ['math'])
  ];
  const profile = calculateAbilityProfile('user', records, 1);
  const stat = profile.stats[0]!;
  assert.equal(stat.accepted, 1);
  assert.equal(stat.attempted, 1);
  assert.equal(stat.wrong, 2);
  closeTo(stat.rating, 1200 + 64 * (1 / 1.5 - 0.5));
  assert.equal(profile.problemCount, 1);
});

test('忽略编译错误，并分别计算不同标签', () => {
  const records = [submission(1, 'COMPILATION_ERROR', ['dp']), submission(2, 'OK', ['dp', 'greedy'])];
  const profile = calculateAbilityProfile('user', records, 1);
  assert.equal(profile.stats.length, 2);
  assert.equal(profile.stats.every(stat => stat.wrong === 0 && stat.attempted === 1), true);
  assert.equal(profile.stats.every(stat => Math.abs(stat.rating - 1216) < 1e-8), true);
});

test('越级 AC 比低难度 AC 获得更多 Rating', () => {
  const easy = calculateAbilityProfile('user', [submission(1, 'OK', ['dp'], 800)], 1);
  const hard = calculateAbilityProfile('user', [submission(1, 'OK', ['dp'], 1600)], 1);
  assert.ok(hard.stats[0]!.rating > easy.stats[0]!.rating);
  closeTo(easy.stats[0]!.rating, 832);
});

test('未 AC 题目的多次 WA 会增加惩罚，但每题只结算一次', () => {
  const once = calculateAbilityProfile('user', [submission(1, 'WRONG_ANSWER')], 1);
  const five = calculateAbilityProfile('user', [
    submission(1, 'WRONG_ANSWER'), submission(2, 'WRONG_ANSWER'), submission(3, 'WRONG_ANSWER'),
    submission(4, 'WRONG_ANSWER'), submission(5, 'WRONG_ANSWER')
  ], 1);
  closeTo(once.stats[0]!.rating, 1164.8);
  closeTo(five.stats[0]!.rating, 1152);
  assert.equal(five.problemCount, 1);
});

test('标签默认等权，有序主辅模式使用归一化衰减权重', () => {
  const equal = ratingTagWeights(['dp', 'greedy', 'math']);
  closeTo(equal.get('dp')!, 1 / 3);
  closeTo(equal.get('greedy')!, 1 / 3);
  const ordered = ratingTagWeights(['dp', 'greedy', 'math'], true);
  closeTo(ordered.get('dp')!, 4 / 7);
  closeTo(ordered.get('greedy')!, 2 / 7);
  closeTo(ordered.get('math')!, 1 / 7);
  closeTo([...ordered.values()].reduce((sum, value) => sum + value, 0), 1);
});

test('总 Rating 等于所有标签组成贡献之和，权重之和为 1', () => {
  const records = [
    submission(1, 'OK', ['dp'], 1400, 100, 'A'),
    submission(2, 'WRONG_ANSWER', ['greedy'], 1200, 101, 'A')
  ];
  const profile = calculateAbilityProfile('user', records, 1);
  const contribution = profile.stats.reduce((sum, stat) => sum + stat.contribution, 0);
  closeTo(profile.rating!, contribution);
  closeTo(profile.stats.reduce((sum, stat) => sum + stat.weight, 0), 1);
});

test('历史合并按提交 ID 去重，补题 AC 替换未 AC 结果', () => {
  const first = buildRatingHistory('user', [submission(1, 'WRONG_ANSWER')]);
  const merged = buildRatingHistory('user', [submission(1, 'WRONG_ANSWER'), submission(2, 'OK')], first);
  assert.equal(merged.problems.length, 1);
  assert.equal(merged.problems[0]?.attempts.length, 2);
  const profile = calculateRatingProfile('user', merged, 1);
  assert.equal(profile.stats[0]?.accepted, 1);
  assert.equal(profile.stats[0]?.wrong, 1);
  assert.equal(profile.problemCount, 1);
});

test('不同提交输入顺序的历史重放结果完全一致', () => {
  const records = [
    submission(1, 'WRONG_ANSWER', ['dp'], 1300, 100, 'A', 10),
    submission(2, 'OK', ['dp'], 1300, 100, 'A', 20),
    submission(3, 'OK', ['math'], 1500, 101, 'A', 30)
  ];
  const first = calculateAbilityProfile('user', records, 99);
  const second = calculateAbilityProfile('user', [...records].reverse(), 99);
  assert.deepEqual(second, first);
});

test('首次 AC 后的 WA 不影响该题结算', () => {
  const profile = calculateAbilityProfile('user', [
    submission(1, 'OK'), submission(2, 'WRONG_ANSWER'), submission(3, 'WRONG_ANSWER')
  ], 1);
  assert.equal(profile.stats[0]?.wrong, 0);
  closeTo(profile.stats[0]!.rating, 1232);
});

test('无 Rating、无标签和非普通题目不参与计分，总评为空', () => {
  const noRating = submission(1, 'OK', ['dp']);
  noRating.problem.rating = undefined;
  const noTags = submission(2, 'OK', [], 1200, 101);
  const gym = submission(3, 'OK', ['dp'], 1200, 102);
  gym.problem.problemsetName = 'gym';
  const profile = calculateAbilityProfile('user', [noRating, noTags, gym], 1);
  assert.equal(profile.stats.length, 0);
  assert.equal(profile.problemCount, 0);
  assert.equal(profile.rating, null);
});

test('最近事件保留逐题标签变化与前后 Rating', () => {
  const profile = calculateAbilityProfile('user', [submission(1, 'OK', ['dp', 'greedy'], 1600)], 1, {
    orderedTagPriority: true
  });
  assert.equal(profile.recentEvents.length, 1);
  assert.equal(profile.recentEvents[0]?.changes.length, 2);
  assert.ok(profile.recentEvents[0]!.changes[0]!.delta > profile.recentEvents[0]!.changes[1]!.delta);
  closeTo(profile.recentEvents[0]!.changes[0]!.after - profile.recentEvents[0]!.changes[0]!.before,
    profile.recentEvents[0]!.changes[0]!.delta);
});
