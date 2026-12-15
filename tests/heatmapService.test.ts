import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMonthlyHeatmaps, ratingTier } from '../src/services/heatmapService';
import { Submission } from '../src/types';

const now = new Date(2026, 10, 26, 15, 0, 0).getTime();
const at = (day: number, hour = 12): number => new Date(2026, 10, day, hour).getTime() / 1000;

function accepted(id: number, timestamp: number, rating: number | undefined, index = 'A', contestId = 2000): Submission {
  return {
    id,
    contestId,
    creationTimeSeconds: timestamp,
    verdict: 'OK',
    problem: { contestId, index, name: `${contestId}${index}`, rating, tags: [] }
  };
}

test('热力图始终返回本地时区最近 30 天且包含今天', () => {
  const stats = buildMonthlyHeatmaps('user', [], now);
  assert.equal(stats.days.length, 30);
  assert.equal(stats.from, '2026-10-28');
  assert.equal(stats.to, '2026-11-26');
  assert.equal(stats.days[0]?.weekday, 2);
  assert.equal(stats.totalSolved, 0);
});

test('只统计窗口内 AC，过滤 WA、窗口外和未来的提交', () => {
  const records = [
    accepted(1, at(26, 10), 1200),
    { ...accepted(2, at(26, 11), 1600, 'B'), verdict: 'WRONG_ANSWER' },
    accepted(3, at(27), 1400),
    accepted(4, at(26, 23) + 60 * 60, 1900)
  ];
  const stats = buildMonthlyHeatmaps('user', records, now);
  assert.equal(stats.days[29]?.count, 1);
  assert.equal(stats.totalSolved, 1);
  assert.equal(stats.activeDays, 1);
});

test('同一天同一题重复 AC 只计一次，不同题分别计数', () => {
  const records = [
    accepted(1, at(26, 9), 1200),
    accepted(2, at(26, 10), 1200),
    accepted(3, at(26, 11), 1500, 'B'),
    accepted(4, at(25), 1300)
  ];
  const stats = buildMonthlyHeatmaps('user', records, now);
  assert.equal(stats.days[29]?.count, 2);
  assert.equal(stats.totalSolved, 2);
  assert.equal(stats.maxDailySolved, 2);
});

test('每天选择最高 Rating，Rating 相同时选择最近 AC 的题目', () => {
  const records = [
    accepted(1, at(26, 9), 1200),
    accepted(2, at(26, 10), 1900, 'B'),
    accepted(3, at(26, 11), 1900, 'C')
  ];
  const day = buildMonthlyHeatmaps('user', records, now).days[29]!;
  assert.equal(day.maxRating, 1900);
  assert.equal(day.maxProblem?.index, 'C');
  assert.equal(day.ratingTier, 'candidate-master');
});

test('有 AC 但全部无 Rating 时保留做题数且不着段位色', () => {
  const day = buildMonthlyHeatmaps('user', [accepted(1, at(26), undefined)], now).days[29]!;
  assert.equal(day.count, 1);
  assert.equal(day.maxRating, null);
  assert.equal(day.ratingTier, null);
  assert.equal(day.maxProblem, null);
});

test('绿色档位按当月单日最大值自适应且零题不着色', () => {
  const records = [
    accepted(1, at(26), 800, 'A'),
    accepted(2, at(25), 800, 'B'),
    accepted(3, at(25), 800, 'C'),
    accepted(4, at(25), 800, 'D'),
    accepted(5, at(25), 800, 'E')
  ];
  const stats = buildMonthlyHeatmaps('user', records, now);
  assert.equal(stats.days[27]?.activityLevel, 0);
  assert.equal(stats.days[28]?.activityLevel, 4);
  assert.equal(stats.days[29]?.activityLevel, 1);
});

test('Codeforces Rating 段位色阈值正确', () => {
  assert.equal(ratingTier(1199), 'newbie');
  assert.equal(ratingTier(1200), 'pupil');
  assert.equal(ratingTier(1400), 'specialist');
  assert.equal(ratingTier(1600), 'expert');
  assert.equal(ratingTier(1900), 'candidate-master');
  assert.equal(ratingTier(2100), 'master');
  assert.equal(ratingTier(2300), 'international-master');
  assert.equal(ratingTier(2400), 'grandmaster');
  assert.equal(ratingTier(2600), 'international-grandmaster');
  assert.equal(ratingTier(3000), 'legendary');
  assert.equal(ratingTier(undefined), null);
});
