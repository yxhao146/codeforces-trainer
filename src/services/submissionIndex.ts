import { Problem, Submission, SubmissionIndex, SubmissionIndexEntry, problemId } from '../types';

export type VerdictCategory = 'accepted' | 'wrong' | 'resource' | 'runtime' | 'compilation' | 'other' | 'testing';

export function categorizeVerdict(verdict?: string): VerdictCategory {
  if (verdict === 'OK') return 'accepted';
  if (verdict === 'WRONG_ANSWER' || verdict === 'PRESENTATION_ERROR') return 'wrong';
  if (verdict === 'TIME_LIMIT_EXCEEDED' || verdict === 'MEMORY_LIMIT_EXCEEDED' || verdict === 'IDLENESS_LIMIT_EXCEEDED') return 'resource';
  if (verdict === 'RUNTIME_ERROR' || verdict === 'CRASHED' || verdict === 'SECURITY_VIOLATED') return 'runtime';
  if (verdict === 'COMPILATION_ERROR' || verdict === 'INPUT_PREPARATION_CRASHED') return 'compilation';
  if (!verdict || verdict === 'TESTING') return 'testing';
  return 'other';
}

export function isFinalSubmissionVerdict(verdict?: string): boolean {
  return categorizeVerdict(verdict) !== 'testing';
}

function indexEntry(submission: Submission): SubmissionIndexEntry | undefined {
  if (submission.problem.contestId === undefined) return undefined;
  return {
    id: submission.id,
    creationTimeSeconds: submission.creationTimeSeconds,
    verdict: submission.verdict,
    problem: { ...submission.problem, tags: [...submission.problem.tags] },
    programmingLanguage: submission.programmingLanguage
  };
}

export function mergeSubmissionIndex(handle: string, submissions: Submission[], previous?: SubmissionIndex, now = Date.now()): SubmissionIndex {
  const byId = new Map<number, SubmissionIndexEntry>();
  if (previous?.handle === handle) {
    for (const entry of previous.entries) byId.set(entry.id, { ...entry, problem: { ...entry.problem, tags: [...entry.problem.tags] } });
  }
  for (const submission of submissions) {
    const entry = indexEntry(submission);
    if (entry) byId.set(entry.id, entry);
  }
  return {
    version: 1,
    handle,
    updatedAt: now,
    entries: [...byId.values()].sort((a, b) => a.creationTimeSeconds - b.creationTimeSeconds || a.id - b.id)
  };
}

export function solvedProblemIds(index?: SubmissionIndex): Set<string> {
  const solved = new Set<string>();
  for (const entry of index?.entries ?? []) {
    if (categorizeVerdict(entry.verdict) === 'accepted') solved.add(problemId(entry.problem as Problem & { contestId: number }));
  }
  return solved;
}

export function attemptedProblemIds(index?: SubmissionIndex): Set<string> {
  const attempted = new Set<string>();
  for (const entry of index?.entries ?? []) {
    const category = categorizeVerdict(entry.verdict);
    if (category !== 'accepted' && category !== 'testing') attempted.add(problemId(entry.problem as Problem & { contestId: number }));
  }
  return attempted;
}

export function latestSubmissionForSource(index: SubmissionIndex | undefined, key: { contestId: number; index: string }, sourceHash: string, startedAt: number, hashes: ReadonlyMap<number, string>): SubmissionIndexEntry | undefined {
  if (!index || index.handle === '') return undefined;
  return [...index.entries].reverse().find(entry => {
    const problem = entry.problem;
    return problem.contestId === key.contestId && problem.index.toUpperCase() === key.index.toUpperCase()
      && entry.creationTimeSeconds >= startedAt - 15 && hashes.get(entry.id) === sourceHash;
  });
}
