import { Contest, Problem, ProblemArea, ProblemKey, RecommendationSet, Submission, TrainingPlan, VirtualContest, problemId } from '../types';

/** The editable seven-day plan is authoritative; recommendations are a legacy fallback. */
export function virtualContestProblems(plan: TrainingPlan | undefined, recommendations: RecommendationSet | undefined): Problem[] {
  if (plan?.items.length) return plan.items.map(item => item.problem);
  return recommendations?.items.map(item => item.problem) ?? [];
}

export function createVirtualContest(handle: string, problems: Problem[], durationMinutes: number, now = Date.now()): VirtualContest {
  const unique = [...new Map(problems.filter(problem => problem.contestId !== undefined).map(problem => [problemId(problem as Problem & { contestId: number }), problem])).values()];
  if (!unique.length) throw new Error('没有可用于虚拟比赛的题目。');
  if (!Number.isFinite(durationMinutes) || durationMinutes < 30 || durationMinutes > 360) throw new Error('虚拟比赛时长应为 30～360 分钟。');
  const durationSeconds = Math.round(durationMinutes * 60);
  return {
    version: 1,
    handle,
    startedAt: now,
    endsAt: now + durationSeconds * 1000,
    durationSeconds,
    status: 'running',
    problems: unique,
    unlockedIds: unique[0]!.contestId !== undefined ? [problemId(unique[0] as Problem & { contestId: number })] : [],
    completedIds: [],
    mode: 'custom'
  };
}

function createOfficialContest(handle: string, contest: Contest, problems: Problem[], mode: 'virtual' | 'live', now: number): VirtualContest {
  if (!problems.length) throw new Error('该比赛暂无可用题目。');
  if (!contest.startTimeSeconds) throw new Error('该比赛缺少开赛时间。');
  const startedAt = mode === 'virtual' ? now : contest.startTimeSeconds * 1000;
  const endsAt = startedAt + contest.durationSeconds * 1000;
  const unlockedIds = problems.map(problem => problemId(problem as Problem & { contestId: number }));
  return {
    version: 1, handle, startedAt, endsAt, durationSeconds: contest.durationSeconds,
    status: now >= endsAt ? 'finished' : 'running', problems, unlockedIds, completedIds: [],
    mode, contestId: contest.id, contestName: contest.name
  };
}

export function createOfficialVirtualContest(handle: string, contest: Contest, problems: Problem[], now = Date.now()): VirtualContest {
  if (contest.phase !== 'FINISHED') throw new Error('只有已结束的比赛可以创建官网虚拟赛。');
  return createOfficialContest(handle, contest, problems, 'virtual', now);
}

export function createLiveContest(handle: string, contest: Contest, problems: Problem[], now = Date.now()): VirtualContest {
  if (contest.phase !== 'CODING') throw new Error('真实比赛当前不在比赛阶段。');
  return createOfficialContest(handle, contest, problems, 'live', now);
}

export function contestAreaForProblem(contest: VirtualContest | undefined, key: ProblemKey, now = Date.now()): ProblemArea {
  if (!contest || (contest.mode !== 'virtual' && contest.mode !== 'live') || contest.contestId !== key.contestId) return 'problemset';
  if (contest.status !== 'running' || now >= contest.endsAt) return 'problemset';
  return contest.problems.some(problem => problem.contestId === key.contestId && problem.index.toUpperCase() === key.index.toUpperCase()) ? 'contest' : 'problemset';
}

export function syncVirtualContestAccepted(contest: VirtualContest, submissions: readonly Submission[]): VirtualContest {
  const mode = contest.mode ?? 'custom';
  const acceptedIds = new Set<string>();
  for (const submission of submissions) {
    if (submission.verdict !== 'OK') continue;
    const createdAt = submission.creationTimeSeconds * 1000;
    if (createdAt < contest.startedAt - 2000 || createdAt > contest.endsAt + 2000) continue;
    const participantType = submission.author?.participantType;
    if (mode === 'virtual') {
      if (submission.contestId !== contest.contestId || participantType && participantType !== 'VIRTUAL') continue;
    } else if (mode === 'live') {
      if (submission.contestId !== contest.contestId || participantType && participantType !== 'CONTESTANT') continue;
    }
    const submissionContestId = submission.problem.contestId ?? submission.contestId;
    const problem = contest.problems.find(item => item.contestId === submissionContestId && item.index.toUpperCase() === submission.problem.index.toUpperCase());
    if (problem?.contestId !== undefined) acceptedIds.add(problemId(problem as Problem & { contestId: number }));
  }
  const newlyAccepted = [...acceptedIds].filter(id => !contest.completedIds.includes(id));
  if (!newlyAccepted.length) return contest;
  const completedIds = [...contest.completedIds, ...newlyAccepted];
  const unlockedIds = [...contest.unlockedIds];
  if (mode === 'custom') {
    for (let count = 0; count < newlyAccepted.length; count++) {
      const next = contest.problems.find(problem => problem.contestId !== undefined && !unlockedIds.includes(problemId(problem as Problem & { contestId: number })));
      if (next) unlockedIds.push(problemId(next as Problem & { contestId: number }));
    }
  }
  return { ...contest, completedIds, unlockedIds };
}

export function advanceVirtualContest(contest: VirtualContest, action: 'complete' | 'next' | 'finish', id?: string, now = Date.now()): VirtualContest {
  if (contest.status !== 'running') return contest;
  if (now >= contest.endsAt || action === 'finish' && (!contest.mode || contest.mode === 'custom')) return { ...contest, status: 'finished' };
  if (action === 'complete' && id && contest.unlockedIds.includes(id)) {
    const completedIds = [...new Set([...contest.completedIds, id])];
    const unlockedIds = [...contest.unlockedIds];
    const next = contest.problems.find(problem => problem.contestId !== undefined && !unlockedIds.includes(problemId(problem as Problem & { contestId: number })));
    if (next) unlockedIds.push(problemId(next as Problem & { contestId: number }));
    return { ...contest, completedIds, unlockedIds };
  }
  if (action === 'next') {
    const next = contest.problems.find(problem => problem.contestId !== undefined && !contest.unlockedIds.includes(problemId(problem as Problem & { contestId: number })));
    if (next) return { ...contest, unlockedIds: [...contest.unlockedIds, problemId(next as Problem & { contestId: number })] };
  }
  return contest;
}

export function virtualContestReviewList(contest: VirtualContest): Problem[] {
  return contest.problems.filter(problem => problem.contestId !== undefined && !contest.completedIds.includes(problemId(problem as Problem & { contestId: number })));
}
