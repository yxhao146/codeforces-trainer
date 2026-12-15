import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRatingHistory, calculateRatingProfile } from '../src/services/abilityRating';
import { backtestRatingModel } from '../src/services/ratingBacktest';
import { Problem, Submission } from '../src/types';
const problem: Problem = { contestId: 1, index: 'A', name: 'A', rating: 1200, tags: ['dp'] };
const submission = (id: number, verdict: string, time: number): Submission => ({ id, creationTimeSeconds: time, verdict, problem });
const day = 86400;
test('TLE 和 RE 进入能力结算且保留失败类别', () => {
  const history = buildRatingHistory('u', [submission(1, 'TIME_LIMIT_EXCEEDED', day)]);
  const profile = calculateRatingProfile('u', history, day * 1000);
  assert.equal(profile.version, 4); assert.equal(profile.problemCount, 1);
  assert.equal(profile.recentEvents[0]?.failureCategory, 'resource'); assert.ok(profile.stats[0]!.rating < 1200);
  assert.equal(profile.quality?.resourceFailures, 1);
});
test('CE 只进入工程质量统计，不降低算法 Rating', () => {
  const history = buildRatingHistory('u', [submission(1, 'COMPILATION_ERROR', day)]);
  const profile = calculateRatingProfile('u', history, day * 1000);
  assert.equal(profile.problemCount, 0); assert.equal(profile.rating, null); assert.equal(profile.quality?.compilationErrors, 1);
});
test('时间衰减让近期失败权重大于旧失败', () => {
  const now = 1000 * day;
  const oldHistory = buildRatingHistory('u', [submission(1, 'WRONG_ANSWER', day)]);
  const recentHistory = buildRatingHistory('u', [submission(1, 'WRONG_ANSWER', 999 * day)]);
  const oldProfile = calculateRatingProfile('u', oldHistory, now * 1000, { halfLifeDays: 30 });
  const recentProfile = calculateRatingProfile('u', recentHistory, now * 1000, { halfLifeDays: 30 });
  assert.ok(Math.abs(recentProfile.stats[0]!.lastChange) > Math.abs(oldProfile.stats[0]!.lastChange));
  assert.ok(oldProfile.stats[0]!.effectiveProblems < 0.01);
});
test('回测按时间 80/20 切分并输出合法指标和校准桶', () => {
  const submissions = Array.from({ length: 10 }, (_, index) => ({ ...submission(index + 1, index % 3 === 0 ? 'WRONG_ANSWER' : 'OK', (index + 1) * day), problem: { ...problem, contestId: index + 1 } }));
  const history = buildRatingHistory('u', submissions);
  const result = backtestRatingModel('u', history, {}, 11 * day * 1000);
  assert.equal(result.trainProblems, 8); assert.equal(result.validationProblems, 2);
  assert.ok(result.brierScore >= 0 && result.brierScore <= 1); assert.ok(result.logLoss >= 0); assert.ok(result.buckets.length > 0);
});
test('回测样本不足时明确拒绝', () => {
  assert.throws(() => backtestRatingModel('u', buildRatingHistory('u', [submission(1, 'OK', day)])), /至少需要 10/);
});
