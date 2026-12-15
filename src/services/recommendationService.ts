import { AbilityProfile, Problem, Recommendation, RecommendationHistory, RecommendationSet, Submission, ReviewEntry, WrongProblemListItem, problemId } from '../types';
import { abilityMap } from './abilityProfile';
import { ratingTagWeights } from './abilityRating';

export interface RecommendationOptions {
  count?: number;
  /** Retained for API compatibility; v4 selection is deterministic. */
  random?: () => number;
  ratingLowerOffset?: number;
  ratingUpperOffset?: number;
  orderedTagPriority?: boolean;
  solvedIds?: ReadonlySet<string>;
  attemptedIds?: ReadonlySet<string>;
  excludedIds?: ReadonlySet<string>;
  recommendationHistory?: Readonly<Record<string, number>>;
  recallCount?: number;
  reviews?: Record<string, ReviewEntry>;
  wrongProblems?: WrongProblemListItem[];
  now?: number;
}
interface Scored { problem: Problem; weakTags: string[]; reason: string; score: number }
const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

function eligibleProblems(problems: Problem[], rating: number, lowerOffset: number, upperOffset: number): Problem[] {
  return problems.filter(problem => problem.contestId !== undefined && !problem.problemsetName
    && problem.rating !== undefined && problem.rating >= Math.max(800, rating + lowerOffset) && problem.rating <= rating + upperOffset);
}

function similarity(a: Problem, b: Problem): number {
  const left = new Set(a.tags), right = new Set(b.tags);
  const intersection = [...left].filter(tag => right.has(tag)).length;
  const union = new Set([...left, ...right]).size || 1;
  const ratingNear = 1 - Math.min(1, Math.abs((a.rating ?? 0) - (b.rating ?? 0)) / 400);
  return 0.8 * intersection / union + 0.2 * ratingNear;
}

function stratifiedRecall(scored: Scored[], target: number): Scored[] {
  const groups = new Map<string, Scored[]>();
  for (const item of scored) {
    const bucket = Math.floor((item.problem.rating ?? 0) / 200);
    const key = `${item.weakTags[0] ?? 'general'}:${bucket}`;
    const group = groups.get(key) ?? [];
    group.push(item); groups.set(key, group);
  }
  for (const group of groups.values()) group.sort((a, b) => b.score - a.score || problemId(a.problem as Problem & { contestId: number }).localeCompare(problemId(b.problem as Problem & { contestId: number })));
  const keys = [...groups.keys()].sort();
  const result: Scored[] = [];
  while (result.length < Math.min(target, scored.length)) {
    let progressed = false;
    for (const key of keys) {
      const item = groups.get(key)!.shift();
      if (item) { result.push(item); progressed = true; }
      if (result.length >= target) break;
    }
    if (!progressed) break;
  }
  return result;
}

function diverseSelect(candidates: Scored[], count: number): Scored[] {
  const remaining = [...candidates];
  const selected: Scored[] = [];
  const maxScore = Math.max(...remaining.map(item => item.score), 1e-9);
  while (remaining.length && selected.length < count) {
    let bestIndex = 0, bestValue = -Infinity;
    for (let index = 0; index < remaining.length; index++) {
      const item = remaining[index]!;
      const redundancy = selected.length ? Math.max(...selected.map(other => similarity(item.problem, other.problem))) : 0;
      const value = item.score / maxScore - 0.32 * redundancy;
      if (value > bestValue) { bestValue = value; bestIndex = index; }
    }
    selected.push(remaining.splice(bestIndex, 1)[0]!);
  }
  return selected;
}

function selectWithHistory(scored: Scored[], count: number, recallCount: number, history: Readonly<Record<string, number>>): Scored[] {
  const id = (item: Scored) => problemId(item.problem as Problem & { contestId: number });
  const fresh = scored.filter(item => history[id(item)] === undefined);
  const recallTarget = Math.max(count, Math.min(100, recallCount));
  const selected = diverseSelect(stratifiedRecall(fresh, recallTarget), count);
  if (selected.length >= count) return selected;
  const selectedIds = new Set(selected.map(id));
  const repeated = scored.filter(item => history[id(item)] !== undefined && !selectedIds.has(id(item)))
    .sort((a, b) => history[id(a)]! - history[id(b)]! || b.score - a.score || id(a).localeCompare(id(b)));
  return [...selected, ...repeated.slice(0, count - selected.length)];
}

export function recommendationHistoryForHandle(history: RecommendationHistory | undefined, handle: string): Readonly<Record<string, number>> {
  return history?.handle === handle ? history.recommendedAt : {};
}

export function recordRecommendationHistory(
  history: RecommendationHistory | undefined, handle: string, recommendations: Recommendation[], now = Date.now()
): RecommendationHistory {
  const recommendedAt = history?.handle === handle ? { ...history.recommendedAt } : {};
  for (const recommendation of recommendations) {
    if (recommendation.problem.contestId === undefined) continue;
    recommendedAt[problemId(recommendation.problem as Problem & { contestId: number })] = now;
  }
  return { version: 1, handle, updatedAt: now, recommendedAt };
}

export function generateRecommendations(
  handle: string, rating: number, problems: Problem[], submissions: Submission[],
  profile: AbilityProfile | undefined, options: RecommendationOptions = {}
): RecommendationSet {
  const count = options.count ?? 5;
  const now = options.now ?? Date.now();
  const solved = new Set<string>(options.solvedIds);
  const attempted = new Set<string>(options.attemptedIds);
  for (const submission of submissions) {
    if (submission.problem.contestId === undefined) continue;
    const id = problemId({ contestId: submission.problem.contestId, index: submission.problem.index });
    if (submission.verdict === 'OK') solved.add(id);
    if (submission.verdict && submission.verdict !== 'OK' && submission.verdict !== 'TESTING') attempted.add(id);
  }
  const abilities = abilityMap(profile);
  const overallRating = profile?.rating ?? rating;
  const wrongProblemIds = new Set((options.wrongProblems ?? []).map(item => problemId(item.problem as Problem & { contestId: number })));
  const coolingIds = new Set((options.wrongProblems ?? []).filter(item => item.availableAt > now)
    .map(item => problemId(item.problem as Problem & { contestId: number })));
  const seen = new Set<string>();
  const unique = problems.filter(problem => {
    if (problem.contestId === undefined) return false;
    const id = problemId({ contestId: problem.contestId, index: problem.index });
    if (seen.has(id) || solved.has(id) || options.excludedIds?.has(id) || coolingIds.has(id)) return false;
    seen.add(id); return true;
  });
  const lowerOffset = options.ratingLowerOffset ?? -100;
  const upperOffset = options.ratingUpperOffset ?? 300;
  if (!Number.isFinite(lowerOffset) || !Number.isFinite(upperOffset)) throw new Error('推荐 Rating 偏移必须是有效数字。');
  if (lowerOffset > upperOffset) throw new Error('推荐 Rating 下限偏移不能大于上限偏移。');
  const candidates = eligibleProblems(unique, rating, lowerOffset, upperOffset);
  const scored: Scored[] = candidates.map(problem => {
    const weights = ratingTagWeights(problem.tags ?? [], options.orderedTagPriority);
    const entries = [...weights].map(([tag, weight]) => ({ tag, weight, rating: abilities.get(tag) ?? overallRating }));
    const weakness = entries.length ? entries.reduce((sum, entry) => sum + entry.weight * clamp((overallRating - entry.rating + 400) / 800, 0, 1), 0) : 0.35;
    const tagTarget = entries.length ? entries.reduce((sum, entry) => sum + entry.weight * entry.rating, 0) + 100 : rating + 100;
    const distance = Math.abs((problem.rating ?? rating) - tagTarget);
    const difficultyWeight = Math.exp(-distance / 350);
    const weaknessWeight = Math.exp(1.5 * weakness);
    const id = problemId(problem as Problem & { contestId: number });
    const wrongProblem = wrongProblemIds.has(id);
    const retryWeight = attempted.has(id) || wrongProblem ? 1.35 : 1;
    const review = options.reviews?.[id];
    const reviewWeight = review && review.mistakeType !== 'none' && !review.secondAcceptedAt ? 1.25 : 1;
    const score = difficultyWeight * weaknessWeight * retryWeight * reviewWeight;
    const weakTags = entries.sort((a, b) => a.rating - b.rating || a.tag.localeCompare(b.tag)).slice(0, 2).map(entry => entry.tag);
    const reviewReason = review && review.mistakeType !== 'none' ? '；结合既有错题复盘安排复习' : '';
    const wrongReason = wrongProblem ? '；错题单冷却结束，优先复习' : '';
    const reason = weakTags.length
      ? `难度 ${problem.rating}；训练 ${weakTags.join('、')}（能力 Rating ${weakTags.map(tag => Math.round(abilities.get(tag) ?? overallRating)).join('/')}，总评 ${Math.round(overallRating)}）${attempted.has(id) ? '；优先补齐此前未 AC 题' : ''}${wrongReason}${reviewReason}`
      : `难度 ${problem.rating}；用于拓宽题型${wrongReason}${reviewReason}`;
    return { problem, weakTags, reason, score };
  });
  const selected = selectWithHistory(scored, count, options.recallCount ?? 80, options.recommendationHistory ?? {});
  return {
    generatedAt: now, handle, rating,
    items: selected.map(item => ({ problem: item.problem, weakTags: item.weakTags, reason: item.reason }))
  };
}
