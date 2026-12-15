import { HeatmapDay, MonthlyHeatmapStats, Problem, RatingTier, Submission } from '../types';

export const HEATMAP_DAYS = 30;

function dayKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function localMidnight(timestamp: number): Date {
  const date = new Date(timestamp);
  date.setHours(0, 0, 0, 0);
  return date;
}

export function ratingTier(rating: number | undefined): RatingTier | null {
  if (rating === undefined) return null;
  if (rating >= 3000) return 'legendary';
  if (rating >= 2600) return 'international-grandmaster';
  if (rating >= 2400) return 'grandmaster';
  if (rating >= 2300) return 'international-master';
  if (rating >= 2100) return 'master';
  if (rating >= 1900) return 'candidate-master';
  if (rating >= 1600) return 'expert';
  if (rating >= 1400) return 'specialist';
  if (rating >= 1200) return 'pupil';
  return 'newbie';
}

interface AcceptedProblem {
  problem: Problem;
  lastAcceptedAt: number;
}

export function buildMonthlyHeatmaps(handle: string, submissions: Submission[], now = Date.now()): MonthlyHeatmapStats {
  const today = localMidnight(now);
  const start = new Date(today);
  start.setDate(start.getDate() - (HEATMAP_DAYS - 1));
  const end = new Date(today);
  end.setDate(end.getDate() + 1);
  const days: HeatmapDay[] = [];
  const dayIndexes = new Map<string, number>();

  for (let offset = 0; offset < HEATMAP_DAYS; offset++) {
    const date = new Date(start);
    date.setDate(start.getDate() + offset);
    const key = dayKey(date);
    dayIndexes.set(key, offset);
    days.push({
      date: key,
      dayOfMonth: date.getDate(),
      weekday: (date.getDay() + 6) % 7,
      count: 0,
      activityLevel: 0,
      maxRating: null,
      ratingTier: null,
      maxProblem: null
    });
  }

  const acceptedByDay = new Map<string, Map<string, AcceptedProblem>>();
  const uniqueSolved = new Set<string>();
  submissions.forEach(submission => {
    if (submission.verdict !== 'OK' || !Number.isInteger(submission.problem.contestId)) return;
    const timestamp = submission.creationTimeSeconds * 1000;
    if (timestamp < start.getTime() || timestamp >= end.getTime()) return;
    const key = dayKey(new Date(timestamp));
    if (!dayIndexes.has(key)) return;
    const problemKey = `${submission.problem.contestId}/${submission.problem.index.toUpperCase()}`;
    uniqueSolved.add(problemKey);
    const daily = acceptedByDay.get(key) ?? new Map<string, AcceptedProblem>();
    const previous = daily.get(problemKey);
    if (!previous || timestamp >= previous.lastAcceptedAt) {
      daily.set(problemKey, {
        problem: previous?.problem.rating !== undefined ? previous.problem : submission.problem,
        lastAcceptedAt: timestamp
      });
    }
    acceptedByDay.set(key, daily);
  });

  let maxDailySolved = 0;
  let activeDays = 0;
  days.forEach(day => {
    const solved = [...(acceptedByDay.get(day.date)?.values() ?? [])];
    day.count = solved.length;
    if (day.count > 0) activeDays += 1;
    maxDailySolved = Math.max(maxDailySolved, day.count);
    const highest = solved.reduce<AcceptedProblem | undefined>((best, current) => {
      if (current.problem.rating === undefined) return best;
      if (!best || current.problem.rating! > best.problem.rating!
        || current.problem.rating === best.problem.rating && current.lastAcceptedAt > best.lastAcceptedAt) return current;
      return best;
    }, undefined);
    day.maxRating = highest?.problem.rating ?? null;
    day.ratingTier = ratingTier(highest?.problem.rating);
    day.maxProblem = highest?.problem ?? null;
  });

  days.forEach(day => {
    day.activityLevel = (day.count === 0 ? 0 : Math.min(4, Math.ceil(day.count / maxDailySolved * 4))) as HeatmapDay['activityLevel'];
  });

  return {
    handle,
    from: days[0]!.date,
    to: days[days.length - 1]!.date,
    generatedAt: now,
    totalSolved: uniqueSolved.size,
    activeDays,
    maxDailySolved,
    days
  };
}
