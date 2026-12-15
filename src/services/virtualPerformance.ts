import {
  Contest, ContestRatingChange, ContestStandings, ContestStandingsRow, Submission,
  VirtualContest, VirtualContestPerformance, problemId
} from '../types';

interface ScoreRecord { points: number; penalty: number }
interface RatedParticipant { rating: number; rank: number }
interface ProblemScore {
  wrong: number; acceptedAt?: number; reportedPoints?: number; hasReportedPoints: boolean;
}

const isIcpc = (contest: Contest) => contest.type.toUpperCase() === 'ICPC';
const round = (value: number) => Math.round(value * 10) / 10;

function compareScore(a: ScoreRecord, b: ScoreRecord, icpc: boolean): number {
  if (Math.abs(a.points - b.points) > 1e-7) return b.points - a.points;
  return icpc ? a.penalty - b.penalty : 0;
}

function officialRows(standings: ContestStandings): ContestStandingsRow[] {
  return standings.rows.filter(row => row.party.participantType === 'CONTESTANT' && !row.party.ghost && row.rank > 0);
}

function contestSubmissions(contest: VirtualContest, submissions: readonly Submission[], participantType: 'VIRTUAL' | 'CONTESTANT'): Submission[] {
  return submissions.filter(submission => {
    const actualType = submission.author?.participantType;
    return submission.contestId === contest.contestId
      && (!actualType || actualType === participantType)
      && submission.creationTimeSeconds * 1000 >= contest.startedAt - 2000
      && submission.creationTimeSeconds * 1000 <= contest.endsAt + 2000;
  }).sort((a, b) => a.creationTimeSeconds - b.creationTimeSeconds || a.id - b.id);
}

function calculateScore(contest: VirtualContest, source: Contest, submissions: readonly Submission[]) {
  const icpc = isIcpc(source), byProblem = new Map<string, ProblemScore>();
  for (const submission of submissions) {
    const id = problemId({ contestId: contest.contestId!, index: submission.problem.index });
    if (!contest.problems.some(problem => problem.contestId === contest.contestId && problem.index.toUpperCase() === submission.problem.index.toUpperCase())) continue;
    const score = byProblem.get(id) ?? { wrong: 0, hasReportedPoints: false };
    if (submission.points !== undefined) {
      score.hasReportedPoints = true;
      score.reportedPoints = Math.max(score.reportedPoints ?? 0, submission.points);
    }
    if (submission.verdict === 'OK') score.acceptedAt ??= submission.creationTimeSeconds;
    else if (score.acceptedAt === undefined && submission.verdict && !['TESTING', 'COMPILATION_ERROR', 'SKIPPED'].includes(submission.verdict)) score.wrong += 1;
    byProblem.set(id, score);
  }

  let points = 0, penalty = 0, solved = 0, scoreEstimated = false;
  for (const problem of contest.problems) {
    const score = byProblem.get(problemId(problem as typeof problem & { contestId: number }));
    if (!score) continue;
    if (score.acceptedAt !== undefined) solved += 1;
    if (icpc) {
      points += score.acceptedAt === undefined ? 0 : 1;
      if (score.acceptedAt !== undefined) penalty += Math.floor((score.acceptedAt * 1000 - contest.startedAt) / 60_000) + score.wrong * 20;
      continue;
    }
    if (score.hasReportedPoints) points += score.reportedPoints ?? 0;
    else if (score.acceptedAt !== undefined) {
      scoreEstimated = true;
      if (source.type.toUpperCase() === 'CF' && problem.points !== undefined) {
        const elapsedMinutes = (score.acceptedAt * 1000 - contest.startedAt) / 60_000;
        points += Math.max(0, Math.max(problem.points * 0.3, problem.points * (1 - elapsedMinutes * 0.004)) - score.wrong * 50);
      } else points += problem.points ?? 1;
    } else if (source.type.toUpperCase() === 'IOI' && score.wrong > 0) scoreEstimated = true;
  }
  return { points, penalty, solved, scoreEstimated, icpc };
}

export function calculateRatingChanges(participants: readonly RatedParticipant[]): number[] {
  if (!participants.length) return [];
  if (participants.length === 1) return [0];
  const counts = new Map<number, number>();
  for (const participant of participants) counts.set(participant.rating, (counts.get(participant.rating) ?? 0) + 1);
  const ratings = [...counts.keys()], minimum = Math.min(...ratings), maximum = Math.max(...ratings);
  const lower = minimum - 1000, upper = maximum + 1000;
  const seeds: number[] = [];
  for (let candidate = lower; candidate <= upper; candidate++) {
    let seed = 1;
    for (const rating of ratings) seed += counts.get(rating)! / (1 + 10 ** ((candidate - rating) / 400));
    seeds.push(seed);
  }
  const seedAt = (rating: number): number => {
    const position = Math.max(0, Math.min(seeds.length - 1, Math.round(rating) - lower));
    return seeds[position]! - 0.5;
  };
  const ratingForSeed = (target: number): number => {
    let left = lower, right = upper;
    while (right - left > 1) {
      const middle = Math.floor((left + right) / 2);
      if (seeds[middle - lower]! < target) right = middle;
      else left = middle;
    }
    return left;
  };
  const raw = participants.map(participant => {
    const seed = seedAt(participant.rating);
    return Math.trunc((ratingForSeed(Math.sqrt(participant.rank * seed)) - participant.rating) / 2);
  });
  const count = participants.length;
  const firstCorrection = Math.trunc(-raw.reduce((sum, delta) => sum + delta, 0) / count) - 1;
  const deltas = raw.map(delta => delta + firstCorrection);
  const topCount = Math.min(count, 4 * Math.round(Math.sqrt(count)));
  const top = participants.map((participant, index) => ({ participant, index }))
    .sort((a, b) => b.participant.rating - a.participant.rating).slice(0, topCount);
  const topSum = top.reduce((sum, item) => sum + deltas[item.index]!, 0);
  const secondCorrection = Math.min(0, Math.max(-10, Math.trunc(-topSum / topCount)));
  for (const item of top) deltas[item.index]! += secondCorrection;
  return deltas;
}

function estimatePerformance(
  contest: VirtualContest,
  submissions: readonly Submission[],
  standings: ContestStandings,
  ratingChanges: readonly ContestRatingChange[],
  currentRating: number,
  participantType: 'VIRTUAL' | 'CONTESTANT',
  officialHandle: string | undefined,
  now: number
): VirtualContestPerformance {
  const expectedMode = participantType === 'VIRTUAL' ? 'virtual' : 'live';
  if (contest.mode !== expectedMode || contest.contestId === undefined) throw new Error('比赛类型与赛况估算方式不匹配。');
  const relevant = contestSubmissions(contest, submissions, participantType);
  const calculated = calculateScore(contest, standings.contest, relevant);
  const normalizedHandle = officialHandle?.toLocaleLowerCase();
  const allRows = officialRows(standings);
  const ownRow = normalizedHandle ? allRows.find(row => row.party.members.some(member => member.handle.toLocaleLowerCase() === normalizedHandle)) : undefined;
  const own: ScoreRecord = ownRow ? { points: ownRow.points, penalty: ownRow.penalty } : { points: calculated.points, penalty: calculated.penalty };
  const rows = normalizedHandle ? allRows.filter(row => !row.party.members.some(member => member.handle.toLocaleLowerCase() === normalizedHandle)) : allRows;
  const rank = ownRow?.rank ?? 1 + rows.filter(row => compareScore(own, row, calculated.icpc) > 0).length;
  const performance: VirtualContestPerformance = {
    calculatedAt: now, scoring: calculated.icpc ? 'ICPC' : 'POINTS', score: round(own.points), penalty: own.penalty,
    solved: calculated.solved, submissionCount: relevant.length, rank, totalParticipants: allRows.length + (normalizedHandle ? 0 : 1),
    scoreEstimated: ownRow ? false : calculated.scoreEstimated
  };
  const changes = normalizedHandle ? ratingChanges.filter(change => change.handle.toLocaleLowerCase() !== normalizedHandle) : ratingChanges;
  if (!changes.length) {
    performance.ratingNote = '该场没有可用的 Rating 变化数据，可能是不计 Rating 的比赛。';
    return performance;
  }

  const rowByHandle = new Map<string, ContestStandingsRow>();
  for (const row of rows) for (const member of row.party.members) rowByHandle.set(member.handle.toLocaleLowerCase(), row);
  let ratedRank = 1;
  const participants: RatedParticipant[] = changes.map(change => {
    const row = rowByHandle.get(change.handle.toLocaleLowerCase());
    const comparison = row ? compareScore(own, row, calculated.icpc) : rank - change.rank;
    if (comparison > 0) ratedRank += 1;
    return { rating: change.oldRating, rank: change.rank + (comparison < 0 ? 1 : 0) };
  });
  const expectedRank = 1 + changes.reduce((sum, change) => sum + 1 / (1 + 10 ** ((currentRating - change.oldRating) / 400)), 0);
  participants.push({ rating: currentRating, rank: ratedRank });
  const deltas = calculateRatingChanges(participants);
  const ratingDelta = deltas[deltas.length - 1]!;
  performance.ratedRank = ratedRank;
  performance.expectedRank = round(expectedRank);
  performance.ratingBefore = currentRating;
  performance.ratingDelta = ratingDelta;
  performance.ratingAfter = Math.max(0, currentRating + ratingDelta);
  performance.ratingNote = normalizedHandle
    ? '使用实时榜单和参赛者当前 Rating 预测；比赛未结束，结果仍会变化。'
    : '使用该场正式选手旧 Rating 与公开算法估算，非 Codeforces 官方结果。';
  return performance;
}

export function estimateVirtualPerformance(
  contest: VirtualContest,
  submissions: readonly Submission[],
  standings: ContestStandings,
  ratingChanges: readonly ContestRatingChange[],
  currentRating: number,
  now = Date.now()
): VirtualContestPerformance {
  return estimatePerformance(contest, submissions, standings, ratingChanges, currentRating, 'VIRTUAL', undefined, now);
}

export function estimateOfficialPerformance(
  contest: VirtualContest,
  submissions: readonly Submission[],
  standings: ContestStandings,
  ratingChanges: readonly ContestRatingChange[],
  currentRating: number,
  handle: string,
  now = Date.now()
): VirtualContestPerformance {
  return estimatePerformance(contest, submissions, standings, ratingChanges, currentRating, 'CONTESTANT', handle, now);
}
