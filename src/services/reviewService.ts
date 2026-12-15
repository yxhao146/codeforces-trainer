import { ProblemKey, ReviewEntry, problemId } from '../types';

export function emptyReview(key: ProblemKey, now = Date.now()): ReviewEntry {
  return { problemId: problemId(key), updatedAt: now, mistakeType: 'none', cause: '', solution: '', complexity: '', notes: '', revisitedAt: [] };
}

export function upsertReview(entries: Record<string, ReviewEntry>, entry: ReviewEntry): Record<string, ReviewEntry> {
  const clean: ReviewEntry = {
    ...entry,
    cause: entry.cause.slice(0, 1000),
    solution: entry.solution.slice(0, 2000),
    complexity: entry.complexity.slice(0, 100),
    notes: entry.notes.slice(0, 4000),
    updatedAt: Date.now()
  };
  return { ...entries, [entry.problemId]: clean };
}

/** Deliberately excludes cause, solution and free-form private notes from AI input. */
export function reviewSummary(entries: Record<string, ReviewEntry>): Array<{ problemId: string; mistakeType: ReviewEntry['mistakeType']; needsReview: boolean }> {
  return Object.values(entries).map(entry => ({
    problemId: entry.problemId,
    mistakeType: entry.mistakeType,
    needsReview: entry.mistakeType !== 'none' && !entry.secondAcceptedAt
  }));
}
