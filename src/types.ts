export interface Problem {
  contestId?: number;
  problemsetName?: string;
  index: string;
  name: string;
  type?: string;
  points?: number;
  rating?: number;
  tags: string[];
}

export interface ProblemStatistic { contestId?: number; index: string; solvedCount?: number }
export interface ProblemsetResult { problems: Problem[]; problemStatistics: ProblemStatistic[] }
export interface Contest {
  id: number; name: string; type: string;
  phase: 'BEFORE' | 'CODING' | 'PENDING_SYSTEM_TEST' | 'SYSTEM_TEST' | 'FINISHED';
  frozen: boolean; durationSeconds: number; startTimeSeconds?: number; relativeTimeSeconds?: number;
}
export interface CfUser { handle: string; rating?: number; maxRating?: number; rank?: string; maxRank?: string }
export interface Submission {
  id: number; contestId?: number; creationTimeSeconds: number; relativeTimeSeconds?: number;
  problem: Problem; verdict?: string; programmingLanguage?: string; testset?: string; points?: number;
  passedTestCount?: number; timeConsumedMillis?: number; memoryConsumedBytes?: number;
  author?: { participantType?: string; members?: Array<{ handle: string }> };
}
export interface ContestProblemResult {
  points: number; rejectedAttemptCount: number; type?: string; bestSubmissionTimeSeconds?: number;
}
export interface ContestStandingsRow {
  party: { members: Array<{ handle: string }>; participantType: string; ghost?: boolean };
  rank: number; points: number; penalty: number; problemResults: ContestProblemResult[];
}
export interface ContestStandings { contest: Contest; problems: Problem[]; rows: ContestStandingsRow[] }
export interface ContestRatingChange {
  contestId: number; handle: string; rank: number; oldRating: number; newRating: number;
}

export interface RatingAttempt {
  id: number;
  /** Old v1 records contain OK/WRONG_ANSWER; v4 keeps the complete verdict. */
  verdict: string;
  creationTimeSeconds: number;
}
export interface RatingProblemRecord { problem: Problem; attempts: RatingAttempt[] }
export interface RatingHistory { handle: string; problems: RatingProblemRecord[] }
export interface AbilityTagChange { tag: string; weight: number; before: number; after: number; delta: number; expected: number; actual: number }
export interface AbilityRatingEvent {
  problem: Problem; accepted: boolean; wrong: number; eventTime: number;
  changes: AbilityTagChange[];
  failureCategory?: 'wrong' | 'resource' | 'runtime' | 'other';
  evidenceWeight?: number;
}
export interface AbilityStat {
  tag: string; rating: number; accepted: number; attempted: number; wrong: number;
  effectiveProblems: number; lastChange: number; weight: number; contribution: number; confidence: number;
  compilationErrors?: number;
}
export interface AbilityProfile {
  version: 3 | 4; handle: string; generatedAt: number; rating: number | null;
  problemCount: number; stats: AbilityStat[]; recentEvents: AbilityRatingEvent[];
  halfLifeDays?: number;
  quality?: { compilationErrors: number; resourceFailures: number; runtimeFailures: number };
}
export interface Recommendation { problem: Problem; weakTags: string[]; reason: string }
export interface RecommendationSet {
  generatedAt: number; handle: string; rating: number; items: Recommendation[];
  mode?: 'algorithm' | 'ai'; goal?: string; aiModel?: string; fallbackReason?: string;
}
export interface RecommendationHistory {
  version: 1; handle: string; updatedAt: number;
  recommendedAt: Record<string, number>;
}

export interface SubmissionIndexEntry {
  id: number; creationTimeSeconds: number; verdict?: string; problem: Problem; programmingLanguage?: string;
}
export interface SubmissionIndex { version: 1; handle: string; updatedAt: number; entries: SubmissionIndexEntry[] }
export interface SubmissionTask {
  version: 1; handle: string; key: ProblemKey; sourceHash: string; language: string;
  startedAt: number; status: 'submitting' | 'submitted' | 'unknown' | 'judging' | 'finished';
  submissionId?: number; knownIdsBefore: number[]; updatedAt: number;
}

export interface TrainingItem extends Recommendation {
  scheduledDate: string; addedAt: number;
}
export interface TrainingPlan { version: 1; handle: string; updatedAt: number; items: TrainingItem[] }

export type WrongProblemSource = 'submission' | 'manual';
export interface ManualWrongProblem { problem: Problem; addedAt: number; lastMarkedAt: number }
export interface WrongProblemBook {
  version: 1; handle: string; updatedAt: number;
  items: Record<string, ManualWrongProblem>;
}
export interface WrongProblemListItem {
  problem: Problem; sources: WrongProblemSource[];
  addedAt: number; lastFailedAt: number; availableAt: number; failedAttempts: number;
}

export interface ReviewEntry {
  problemId: string; updatedAt: number;
  mistakeType: 'none' | 'idea' | 'boundary' | 'complexity' | 'implementation' | 'runtime' | 'compilation' | 'other';
  cause: string; solution: string; complexity: string; notes: string;
  secondAcceptedAt?: number; revisitedAt: number[];
}
export interface SourceBinding { uri: string; language: string; updatedAt: number }
export type ContestMode = 'custom' | 'virtual' | 'live';
export type ProblemArea = 'problemset' | 'contest';
export interface VirtualContestPerformance {
  calculatedAt: number; scoring: 'ICPC' | 'POINTS'; score: number; penalty: number; solved: number; submissionCount: number;
  rank: number; totalParticipants: number; scoreEstimated: boolean;
  ratedRank?: number; expectedRank?: number; ratingBefore?: number; ratingDelta?: number; ratingAfter?: number;
  ratingNote?: string;
}
export interface VirtualContest {
  version: 1; handle: string; startedAt: number; endsAt: number; durationSeconds: number;
  status: 'running' | 'finished'; problems: Problem[]; unlockedIds: string[]; completedIds: string[];
  mode?: ContestMode; contestId?: number; contestName?: string; performance?: VirtualContestPerformance;
}
export interface ContestRegistration {
  contestId: number; handle: string; mode: 'regular' | 'virtual'; registeredAt: number; verified?: boolean;
  rated?: boolean;
}
export interface ProblemKey { contestId: number; index: string }
export interface ProblemDocument {
  key: ProblemKey; problem: Problem; originalHtml: string; area?: ProblemArea; translatedHtml?: string;
  translatedTarget?: string; translatedProvider?: 'deepseek' | 'deepl' | 'microsoft' | 'mymemory';
  cachedAt?: number;
}
export interface LocalSample { input: string; output: string }
export interface LocalRunResult {
  index: number; status: 'passed' | 'wrong' | 'timeout' | 'error';
  input: string; expected: string; actual: string; error: string; durationMs: number;
}

export type RatingTier = 'newbie' | 'pupil' | 'specialist' | 'expert' | 'candidate-master' | 'master' | 'international-master' | 'grandmaster' | 'international-grandmaster' | 'legendary';
export interface HeatmapDay {
  date: string; dayOfMonth: number; weekday: number; count: number; activityLevel: 0 | 1 | 2 | 3 | 4;
  maxRating: number | null; ratingTier: RatingTier | null; maxProblem: Problem | null;
}
export interface MonthlyHeatmapStats {
  handle: string; from: string; to: string; generatedAt: number;
  totalSolved: number; activeDays: number; maxDailySolved: number; days: HeatmapDay[];
}

export type SubmitMessage =
  | { type: 'submit'; key: ProblemKey }
  | { type: 'translate'; key: ProblemKey }
  | { type: 'openExternal'; key: ProblemKey }
  | { type: 'openSource'; key: ProblemKey }
  | { type: 'copySample'; key: ProblemKey; requestId: number; text: string }
  | { type: 'runSamples'; key: ProblemKey }
  | { type: 'saveReview'; key: ProblemKey; review: ReviewEntry };

export const problemId = (problem: ProblemKey): string => `${problem.contestId}/${problem.index}`;
export const problemUrl = (problem: ProblemKey): string =>
  `https://codeforces.com/problemset/problem/${problem.contestId}/${encodeURIComponent(problem.index)}`;
