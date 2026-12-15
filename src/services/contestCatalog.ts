import { Contest } from '../types';

export type ContestPhaseFilter = 'ALL' | Contest['phase'];

export function searchContests(contests: readonly Contest[], query: string, phase: ContestPhaseFilter = 'ALL'): Contest[] {
  const normalized = query.trim().toLocaleLowerCase();
  return contests.filter(contest => {
    if (phase !== 'ALL' && contest.phase !== phase) return false;
    return !normalized || String(contest.id).includes(normalized) || contest.name.toLocaleLowerCase().includes(normalized);
  }).sort((a, b) => {
    const phaseRank = (contest: Contest) => contest.phase === 'CODING' ? 0 : contest.phase === 'BEFORE' ? 1 : 2;
    const rank = phaseRank(a) - phaseRank(b);
    if (rank) return rank;
    const aStart = a.startTimeSeconds ?? 0, bStart = b.startTimeSeconds ?? 0;
    return a.phase === 'BEFORE' ? aStart - bStart : bStart - aStart || b.id - a.id;
  });
}

export function contestPhaseLabel(phase: Contest['phase']): string {
  switch (phase) {
    case 'BEFORE': return '未开赛';
    case 'CODING': return '进行中';
    case 'PENDING_SYSTEM_TEST': return '等待系统评测';
    case 'SYSTEM_TEST': return '系统评测中';
    case 'FINISHED': return '已结束';
  }
}
