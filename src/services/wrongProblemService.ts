import {
  ManualWrongProblem, Problem, SubmissionIndex, WrongProblemBook,
  WrongProblemListItem, WrongProblemSource, problemId
} from '../types';
import { categorizeVerdict } from './submissionIndex';

export const WRONG_PROBLEM_COOLDOWN_MS = 10 * 24 * 60 * 60 * 1000;

type ProblemWithContest = Problem & { contestId: number };
const idOf = (problem: ProblemWithContest): string => problemId(problem);
const copyProblem = <T extends Problem>(problem: T): T => ({ ...problem, tags: [...problem.tags] });

export function emptyWrongProblemBook(handle: string, now = Date.now()): WrongProblemBook {
  return { version: 1, handle, updatedAt: now, items: {} };
}

/** Manual marks are idempotent: repeated clicks never restart the cooldown. */
export function markWrongProblem(
  book: WrongProblemBook | undefined,
  handle: string,
  problem: ProblemWithContest,
  now = Date.now()
): WrongProblemBook {
  const current = book?.handle === handle ? book : emptyWrongProblemBook(handle, now);
  const id = idOf(problem);
  const previous = current.items[id];
  const entry: ManualWrongProblem = {
    problem: copyProblem(problem),
    addedAt: previous?.addedAt ?? now,
    lastMarkedAt: now
  };
  return { ...current, updatedAt: now, items: { ...current.items, [id]: entry } };
}

interface SubmissionFailure {
  problem: ProblemWithContest;
  firstFailedAt: number;
  lastFailedAt: number;
  failedAttempts: number;
}

/**
 * Builds the current unresolved wrong-problem list from the complete submission
 * index plus manual marks. Any observed OK resolves both sources.
 */
export function buildWrongProblemList(
  handle: string,
  index?: SubmissionIndex,
  book?: WrongProblemBook
): WrongProblemListItem[] {
  const solved = new Set<string>();
  const failures = new Map<string, SubmissionFailure>();
  if (index?.handle === handle) {
    for (const entry of index.entries) {
      if (entry.problem.contestId === undefined) continue;
      const problem = entry.problem as ProblemWithContest;
      const id = idOf(problem);
      const category = categorizeVerdict(entry.verdict);
      if (category === 'accepted') { solved.add(id); continue; }
      if (category === 'testing') continue;
      const failedAt = entry.creationTimeSeconds * 1000;
      const previous = failures.get(id);
      failures.set(id, {
        problem: copyProblem(problem),
        firstFailedAt: Math.min(previous?.firstFailedAt ?? failedAt, failedAt),
        lastFailedAt: Math.max(previous?.lastFailedAt ?? failedAt, failedAt),
        failedAttempts: (previous?.failedAttempts ?? 0) + 1
      });
    }
  }

  const manual = book?.handle === handle ? book.items : {};
  const ids = new Set([...failures.keys(), ...Object.keys(manual)]);
  const items: WrongProblemListItem[] = [];
  for (const id of ids) {
    if (solved.has(id)) continue;
    const failure = failures.get(id);
    const marked = manual[id];
    if (!failure && !marked) continue;
    const sources: WrongProblemSource[] = [];
    if (failure) sources.push('submission');
    if (marked) sources.push('manual');
    const addedAt = Math.min(failure?.firstFailedAt ?? Number.POSITIVE_INFINITY, marked?.addedAt ?? Number.POSITIVE_INFINITY);
    const lastFailedAt = Math.max(failure?.lastFailedAt ?? 0, marked?.lastMarkedAt ?? 0);
    items.push({
      problem: copyProblem((failure?.problem ?? marked!.problem) as ProblemWithContest),
      sources,
      addedAt,
      lastFailedAt,
      failedAttempts: failure?.failedAttempts ?? 0,
      availableAt: addedAt + WRONG_PROBLEM_COOLDOWN_MS
    });
  }
  return items.sort((a, b) => b.lastFailedAt - a.lastFailedAt
    || idOf(a.problem as ProblemWithContest).localeCompare(idOf(b.problem as ProblemWithContest)));
}
