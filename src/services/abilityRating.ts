import {
  AbilityProfile, AbilityRatingEvent, AbilityStat, Problem, RatingAttempt,
  RatingHistory, RatingProblemRecord, Submission, problemId
} from '../types';
import { categorizeVerdict, VerdictCategory } from './submissionIndex';

const PRIORITY_DECAY = 0.5;
const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));
const compareAttempts = (a: RatingAttempt, b: RatingAttempt): number => a.creationTimeSeconds - b.creationTimeSeconds || a.id - b.id;

function validProblem(problem: Problem): boolean {
  return problem.contestId !== undefined && !problem.problemsetName
    && Number.isFinite(problem.rating) && (problem.rating ?? 0) >= 0
    && problem.tags.some(tag => tag.trim().length > 0);
}

export function ratingTagWeights(tags: string[], orderedTagPriority = false): Map<string, number> {
  const unique = [...new Set(tags.map(tag => tag.trim()).filter(Boolean))];
  const raw = unique.map((_, index) => orderedTagPriority ? PRIORITY_DECAY ** index : 1);
  const total = raw.reduce((sum, value) => sum + value, 0);
  return new Map(unique.map((tag, index) => [tag, total ? raw[index]! / total : 0]));
}

export function buildRatingHistory(handle: string, submissions: Submission[], previous?: RatingHistory): RatingHistory {
  const records = new Map<string, RatingProblemRecord>();
  const attemptsByProblem = new Map<string, Map<number, RatingAttempt>>();
  const problemTimes = new Map<string, number>();
  if (previous?.handle === handle) {
    for (const record of previous.problems) {
      if (!validProblem(record.problem)) continue;
      const id = problemId({ contestId: record.problem.contestId!, index: record.problem.index });
      records.set(id, { problem: record.problem, attempts: record.attempts.map(attempt => ({ ...attempt })) });
      attemptsByProblem.set(id, new Map(record.attempts.map(attempt => [attempt.id, { ...attempt }])));
      problemTimes.set(id, Math.max(0, ...record.attempts.map(attempt => attempt.creationTimeSeconds)));
    }
  }
  for (const submission of submissions) {
    if (!validProblem(submission.problem) || categorizeVerdict(submission.verdict) === 'testing' || categorizeVerdict(submission.verdict) === 'other') continue;
    const problem = submission.problem;
    const id = problemId({ contestId: problem.contestId!, index: problem.index });
    const attempts = attemptsByProblem.get(id) ?? new Map<number, RatingAttempt>();
    attempts.set(submission.id, { id: submission.id, verdict: submission.verdict!, creationTimeSeconds: submission.creationTimeSeconds });
    attemptsByProblem.set(id, attempts);
    if (submission.creationTimeSeconds >= (problemTimes.get(id) ?? -1)) {
      records.set(id, { problem, attempts: [] });
      problemTimes.set(id, submission.creationTimeSeconds);
    }
  }
  const problems = [...attemptsByProblem.entries()].map(([id, attempts]): RatingProblemRecord => ({
    problem: records.get(id)!.problem,
    attempts: [...attempts.values()].sort(compareAttempts)
  })).sort((a, b) => problemId({ contestId: a.problem.contestId!, index: a.problem.index }).localeCompare(problemId({ contestId: b.problem.contestId!, index: b.problem.index })));
  return { handle, problems };
}

export interface ProblemOutcome {
  accepted: boolean;
  wrong: number;
  eventTime: number;
  failureCategory?: 'wrong' | 'resource' | 'runtime' | 'other';
}

export function problemOutcome(record: RatingProblemRecord): ProblemOutcome | undefined {
  const attempts = record.attempts.filter(attempt => {
    const category = categorizeVerdict(attempt.verdict);
    return category !== 'testing' && category !== 'other' && category !== 'compilation';
  }).sort(compareAttempts);
  const firstAccepted = attempts.find(attempt => categorizeVerdict(attempt.verdict) === 'accepted');
  if (firstAccepted) {
    const before = attempts.filter(attempt => compareAttempts(attempt, firstAccepted) < 0);
    const wrong = before.filter(attempt => categorizeVerdict(attempt.verdict) === 'wrong').length;
    return { accepted: true, wrong, eventTime: firstAccepted.creationTimeSeconds };
  }
  if (!attempts.length) return undefined;
  const last = attempts[attempts.length - 1]!;
  const wrong = attempts.filter(attempt => categorizeVerdict(attempt.verdict) === 'wrong').length;
  const category = categorizeVerdict(last.verdict);
  return {
    accepted: false,
    wrong,
    eventTime: last.creationTimeSeconds,
    failureCategory: category === 'accepted' || category === 'compilation' || category === 'testing' ? 'other' : category
  };
}

export interface AbilityRatingOptions {
  orderedTagPriority?: boolean;
  recentEventLimit?: number;
  /** 0 disables decay. Positive values apply exponential evidence decay. */
  halfLifeDays?: number;
}
interface MutableStat {
  rating: number; effectiveProblems: number; accepted: Set<string>; attempted: Set<string>;
  wrong: number; lastChange: number; compilationErrors: number;
}

export function calculateRatingProfile(handle: string, history: RatingHistory, now = Date.now(), options: AbilityRatingOptions = {}): AbilityProfile {
  const byTag = new Map<string, MutableStat>();
  const events: AbilityRatingEvent[] = [];
  const halfLifeDays = Math.max(0, options.halfLifeDays ?? 0);
  const quality = { compilationErrors: 0, resourceFailures: 0, runtimeFailures: 0 };
  for (const record of history.problems) {
    for (const attempt of record.attempts) {
      const category: VerdictCategory = categorizeVerdict(attempt.verdict);
      if (category === 'compilation') quality.compilationErrors += 1;
      if (category === 'resource') quality.resourceFailures += 1;
      if (category === 'runtime') quality.runtimeFailures += 1;
    }
  }
  const orderedRecords = history.problems.map(record => ({ record, result: problemOutcome(record) }))
    .filter((item): item is { record: RatingProblemRecord; result: ProblemOutcome } => Boolean(item.result))
    .sort((a, b) => a.result.eventTime - b.result.eventTime
      || problemId({ contestId: a.record.problem.contestId!, index: a.record.problem.index }).localeCompare(problemId({ contestId: b.record.problem.contestId!, index: b.record.problem.index })));

  for (const { record, result } of orderedRecords) {
    const problem = record.problem;
    const id = problemId({ contestId: problem.contestId!, index: problem.index });
    const weights = ratingTagWeights(problem.tags, options.orderedTagPriority);
    const ageDays = Math.max(0, now / 1000 - result.eventTime) / 86400;
    const evidenceWeight = halfLifeDays > 0 ? 0.5 ** (ageDays / halfLifeDays) : 1;
    const event: AbilityRatingEvent = {
      problem, accepted: result.accepted, wrong: result.wrong, eventTime: result.eventTime,
      changes: [], failureCategory: result.failureCategory, evidenceWeight
    };
    for (const [tag, weight] of weights) {
      const stat = byTag.get(tag) ?? { rating: problem.rating!, effectiveProblems: 0, accepted: new Set<string>(), attempted: new Set<string>(), wrong: 0, lastChange: 0, compilationErrors: 0 };
      const expected = 1 / (1 + 10 ** ((problem.rating! - stat.rating) / 400));
      const actual = result.accepted ? 1 / (1 + 0.25 * Math.min(result.wrong, 8)) : 0;
      const failureBoost = result.failureCategory === 'resource' ? 0.1 : result.failureCategory === 'runtime' ? 0.05 : 0;
      const multiplier = result.accepted ? 1 : 1 + 0.1 * Math.min(result.wrong, 5) + failureBoost;
      const learningRate = 64 / Math.sqrt(1 + stat.effectiveProblems / 20);
      const delta = learningRate * weight * evidenceWeight * multiplier * (actual - expected);
      const before = stat.rating;
      stat.rating = clamp(stat.rating + delta, 0, 3500);
      stat.effectiveProblems += weight * evidenceWeight;
      stat.attempted.add(id);
      if (result.accepted) stat.accepted.add(id);
      stat.wrong += result.wrong;
      stat.lastChange = stat.rating - before;
      byTag.set(tag, stat);
      event.changes.push({ tag, weight, before, after: stat.rating, delta: stat.rating - before, expected, actual });
    }
    events.push(event);
  }
  const totalEffective = [...byTag.values()].reduce((sum, stat) => sum + stat.effectiveProblems, 0);
  const weightedRating = [...byTag.values()].reduce((sum, stat) => sum + stat.effectiveProblems * stat.rating, 0);
  const rating = totalEffective > 0 ? weightedRating / totalEffective : null;
  const stats: AbilityStat[] = [...byTag.entries()].map(([tag, stat]) => {
    const weight = totalEffective > 0 ? stat.effectiveProblems / totalEffective : 0;
    return {
      tag, rating: stat.rating, accepted: stat.accepted.size, attempted: stat.attempted.size, wrong: stat.wrong,
      effectiveProblems: stat.effectiveProblems, lastChange: stat.lastChange, weight,
      contribution: weight * stat.rating, confidence: stat.effectiveProblems / (stat.effectiveProblems + 5),
      compilationErrors: stat.compilationErrors
    };
  }).sort((a, b) => a.rating - b.rating || a.tag.localeCompare(b.tag));
  return {
    version: 4, handle, generatedAt: now, rating, problemCount: events.length, stats,
    recentEvents: events.slice(-(options.recentEventLimit ?? 12)).reverse(), halfLifeDays, quality
  };
}
