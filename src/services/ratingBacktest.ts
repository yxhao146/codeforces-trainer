import { RatingHistory, RatingProblemRecord, problemId } from '../types';
import { AbilityRatingOptions, calculateRatingProfile, problemOutcome, ratingTagWeights } from './abilityRating';

export interface CalibrationBucket { label: string; count: number; acceptedRate: number; predictedRate: number }
export interface BacktestResult {
  trainProblems: number; validationProblems: number; accuracy: number; brierScore: number; logLoss: number;
  cutoff: number; buckets: CalibrationBucket[];
}

const clampProbability = (value: number): number => Math.min(1 - 1e-6, Math.max(1e-6, value));

export function backtestRatingModel(handle: string, history: RatingHistory, options: AbilityRatingOptions = {}, now = Date.now()): BacktestResult {
  const dated = history.problems.map(record => ({ record, outcome: problemOutcome(record) }))
    .filter((item): item is { record: RatingProblemRecord; outcome: NonNullable<ReturnType<typeof problemOutcome>> } => Boolean(item.outcome))
    .sort((a, b) => a.outcome.eventTime - b.outcome.eventTime || problemId(a.record.problem as { contestId: number; index: string }).localeCompare(problemId(b.record.problem as { contestId: number; index: string })));
  if (dated.length < 10) throw new Error('至少需要 10 道有效计分题才能进行时间回测。');
  const split = Math.max(1, Math.min(dated.length - 1, Math.floor(dated.length * 0.8)));
  const cutoff = dated[split - 1]!.outcome.eventTime;
  const train = dated.slice(0, split).map(item => item.record);
  const validation = dated.slice(split);
  const profile = calculateRatingProfile(handle, { handle, problems: train }, now, options);
  const abilities = new Map(profile.stats.map(stat => [stat.tag, stat.rating]));
  const overall = profile.rating ?? 1200;
  const bucketMap = new Map<string, { count: number; actual: number; predicted: number }>();
  let correct = 0, brier = 0, logLoss = 0;
  for (const item of validation) {
    const weights = ratingTagWeights(item.record.problem.tags, options.orderedTagPriority);
    let expected = 0;
    for (const [tag, weight] of weights) {
      const rating = abilities.get(tag) ?? overall;
      expected += weight / (1 + 10 ** ((item.record.problem.rating! - rating) / 400));
    }
    expected = clampProbability(expected);
    const actual = item.outcome.accepted ? 1 : 0;
    if ((expected >= 0.5 ? 1 : 0) === actual) correct += 1;
    brier += (expected - actual) ** 2;
    logLoss += -(actual * Math.log(expected) + (1 - actual) * Math.log(1 - expected));
    const rating = item.record.problem.rating!;
    const label = rating < 1200 ? '<1200' : rating < 1600 ? '1200-1599' : rating < 2000 ? '1600-1999' : rating < 2400 ? '2000-2399' : '2400+';
    const bucket = bucketMap.get(label) ?? { count: 0, actual: 0, predicted: 0 };
    bucket.count += 1; bucket.actual += actual; bucket.predicted += expected;
    bucketMap.set(label, bucket);
  }
  return {
    trainProblems: train.length, validationProblems: validation.length,
    accuracy: correct / validation.length, brierScore: brier / validation.length, logLoss: logLoss / validation.length,
    cutoff,
    buckets: [...bucketMap].map(([label, bucket]) => ({ label, count: bucket.count, acceptedRate: bucket.actual / bucket.count, predictedRate: bucket.predicted / bucket.count }))
  };
}
