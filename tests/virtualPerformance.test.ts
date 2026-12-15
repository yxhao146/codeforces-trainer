import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateRatingChanges, estimateOfficialPerformance, estimateVirtualPerformance } from '../src/services/virtualPerformance';
import { createLiveContest, createOfficialVirtualContest } from '../src/services/virtualContest';
import { Contest, ContestRatingChange, ContestStandings, Problem, Submission } from '../src/types';

const now = 1_700_000_000_000;
const problem = (index: string, points?: number): Problem => ({ contestId: 100, index, name: index, points, tags: [] });
const contest = (type: string): Contest => ({ id: 100, name: 'Test Round', type, phase: 'FINISHED', frozen: false, durationSeconds: 7200, startTimeSeconds: 1000 });
const submission = (id: number, index: string, verdict: string, elapsedMinutes: number, participantType = 'VIRTUAL', points?: number): Submission => ({
  id, contestId: 100, creationTimeSeconds: now / 1000 + elapsedMinutes * 60, problem: problem(index), verdict, points,
  author: { participantType, members: [{ handle: 'me' }] }
});
const row = (handle: string, rank: number, points: number, penalty = 0) => ({
  party: { members: [{ handle }], participantType: 'CONTESTANT' }, rank, points, penalty, problemResults: []
});
const ratingChange = (handle: string, rank: number, oldRating = 1500): ContestRatingChange => ({ contestId: 100, handle, rank, oldRating, newRating: oldRating });

test('ICPC 虚拟赛按解题数和罚时插入正式排名，并排除练习提交', () => {
  const active = createOfficialVirtualContest('me', contest('ICPC'), [problem('A'), problem('B')], now);
  const standings: ContestStandings = {
    contest: contest('ICPC'), problems: [problem('A'), problem('B')],
    rows: [row('first', 1, 2, 30), row('tied', 2, 2, 50), row('last', 3, 1, 10)]
  };
  const submissions = [
    submission(1, 'A', 'WRONG_ANSWER', 5), submission(2, 'A', 'OK', 10), submission(3, 'B', 'OK', 20),
    submission(4, 'A', 'OK', 15, 'PRACTICE')
  ];
  const result = estimateVirtualPerformance(active, submissions, standings, [
    ratingChange('first', 1, 1600), ratingChange('tied', 2, 1500), ratingChange('last', 3, 1400)
  ], 1500, now + 1000);
  assert.equal(result.scoring, 'ICPC');
  assert.equal(result.score, 2);
  assert.equal(result.penalty, 50);
  assert.equal(result.submissionCount, 3);
  assert.equal(result.rank, 2);
  assert.equal(result.totalParticipants, 4);
  assert.equal(result.ratedRank, 2);
  assert.ok(result.expectedRank && result.expectedRank > 1 && result.expectedRank < 4);
  assert.equal(result.ratingAfter, 1500 + result.ratingDelta!);
  assert.match(result.ratingNote!, /非 Codeforces 官方结果/);

  const empty = estimateVirtualPerformance(active, [], standings, [
    ratingChange('first', 1, 1600), ratingChange('tied', 2, 1500), ratingChange('last', 3, 1400)
  ], 1500);
  assert.equal(empty.rank, 4);
  assert.equal(empty.ratedRank, 4);
  assert.equal(empty.score, 0);
});

test('CF 积分赛缺少提交积分时按时间和错误次数估算得分', () => {
  const active = createOfficialVirtualContest('me', contest('CF'), [problem('A', 500)], now);
  const standings: ContestStandings = {
    contest: contest('CF'), problems: [problem('A', 500)], rows: [row('tied', 1, 330), row('next', 2, 320)]
  };
  const result = estimateVirtualPerformance(active, [submission(1, 'A', 'WRONG_ANSWER', 20), submission(2, 'A', 'OK', 60)], standings, [], 1200);
  assert.equal(result.score, 330);
  assert.equal(result.scoreEstimated, true);
  assert.equal(result.rank, 1);
  assert.equal(result.ratingDelta, undefined);
  assert.match(result.ratingNote!, /没有可用的 Rating/);
});

test('Rating 估算具有正确方向，且高 Rating 同名次不会获得更多加分', () => {
  const participants = [{ rating: 1200, rank: 1 }, { rating: 1400, rank: 1 }, { rating: 1600, rank: 1 }];
  const winners = calculateRatingChanges(participants);
  assert.ok(winners[0]! >= winners[1]! && winners[1]! >= winners[2]! && winners[0]! > winners[2]!);
  const direction = calculateRatingChanges([{ rating: 1500, rank: 1 }, { rating: 1500, rank: 2 }]);
  assert.ok(direction[0]! > 0 && direction[1]! < 0);
  assert.deepEqual(calculateRatingChanges([{ rating: 1500, rank: 1 }]), [0]);
});

test('正式比赛使用 API 本人得分罚时和排名且不重复计算本人', () => {
  const liveContest = { ...contest('ICPC'), phase: 'CODING' as const, startTimeSeconds: now / 1000 };
  const active = createLiveContest('me', liveContest, [problem('A'), problem('B')], now);
  const standings: ContestStandings = {
    contest: liveContest, problems: [problem('A'), problem('B')],
    rows: [row('first', 1, 2, 30), row('me', 2, 2, 46), row('last', 3, 1, 10)]
  };
  const submissions = [
    submission(1, 'A', 'WRONG_ANSWER', 5, 'CONTESTANT'), submission(2, 'A', 'OK', 10, 'CONTESTANT'), submission(3, 'B', 'OK', 20, 'CONTESTANT')
  ];
  const result = estimateOfficialPerformance(active, submissions, standings, [
    ratingChange('first', 1, 1600), ratingChange('me', 2, 999), ratingChange('last', 3, 1400)
  ], 1500, 'me', now + 1000);
  assert.equal(result.score, 2);
  assert.equal(result.penalty, 46);
  assert.equal(result.submissionCount, 3);
  assert.equal(result.rank, 2);
  assert.equal(result.totalParticipants, 3);
  assert.equal(result.ratingBefore, 1500);
  assert.match(result.ratingNote!, /实时榜单/);
});
