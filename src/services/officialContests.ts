import { Contest, ContestRegistration, SubmissionIndex } from '../types';
import { attemptedProblemIds, solvedProblemIds } from './submissionIndex';

export interface OfficialContestReference {
  contest: Contest;
  rated?: boolean;
}

export function registeredOfficialContests(
  contests: readonly Contest[],
  registrations: readonly ContestRegistration[],
  handle: string,
  limit = 5
): OfficialContestReference[] {
  if (!handle) return [];
  const registered = new Map<number, ContestRegistration>();
  for (const item of registrations) {
    if (item.handle === handle && item.mode === 'regular' && item.verified !== false) registered.set(item.contestId, item);
  }
  const phaseRank = (phase: Contest['phase']): number => phase === 'CODING' ? 0 : phase === 'BEFORE' ? 1 : phase === 'FINISHED' ? 3 : 2;
  return contests.filter(contest => registered.has(contest.id)).map(contest => ({ contest, rated: registered.get(contest.id)?.rated })).sort((a, b) => {
    const rank = phaseRank(a.contest.phase) - phaseRank(b.contest.phase);
    if (rank) return rank;
    const aStart = a.contest.startTimeSeconds ?? 0, bStart = b.contest.startTimeSeconds ?? 0;
    return a.contest.phase === 'BEFORE' ? aStart - bStart : bStart - aStart || b.contest.id - a.contest.id;
  }).slice(0, limit);
}

export function officialContestStartIsDue(contest: Pick<Contest, 'phase' | 'startTimeSeconds'>, now = Date.now()): boolean {
  return contest.phase === 'BEFORE' && contest.startTimeSeconds !== undefined && contest.startTimeSeconds * 1000 <= now;
}

export type OfficialProblemStatus = 'solved' | 'failed';

export function officialProblemStatuses(index?: SubmissionIndex): Record<string, OfficialProblemStatus> {
  const statuses: Record<string, OfficialProblemStatus> = {};
  for (const id of attemptedProblemIds(index)) statuses[id] = 'failed';
  for (const id of solvedProblemIds(index)) statuses[id] = 'solved';
  return statuses;
}
