import * as vscode from 'vscode';
import {
  AbilityProfile, ContestRegistration, ProblemDocument, RatingHistory, RecommendationHistory, RecommendationSet, ReviewEntry,
  SourceBinding, SubmissionIndex, SubmissionTask, TrainingPlan, VirtualContest, WrongProblemBook
} from '../types';
import { ReliableStorage } from './reliableStorage';

const RECOMMENDATIONS_KEY = 'codeforcesTrainer.recommendations.v1';
const PROFILE_KEY = 'codeforcesTrainer.profile.v4';
const LEGACY_PROFILE_KEY = 'codeforcesTrainer.profile.v3';
const RATING_HISTORY_KEY = 'codeforcesTrainer.ratingHistory.v1';
const DOCUMENTS_KEY = 'codeforcesTrainer.documents.v1';

interface RatingSnapshot { profile: AbilityProfile; history: RatingHistory }
interface BindingMap { [id: string]: SourceBinding }
interface ReviewMap { [id: string]: ReviewEntry }

export class StorageService {
  private readonly rating: ReliableStorage<RatingSnapshot>;
  private readonly submissions: ReliableStorage<SubmissionIndex>;
  private readonly plan: ReliableStorage<TrainingPlan>;
  private readonly reviews: ReliableStorage<ReviewMap>;
  private readonly bindings: ReliableStorage<BindingMap>;
  private readonly virtual: ReliableStorage<VirtualContest>;
  private readonly registrations: ReliableStorage<ContestRegistration[]>;
  private readonly task: ReliableStorage<SubmissionTask>;
  private readonly wrongProblems: ReliableStorage<WrongProblemBook>;
  private readonly recommendationHistory: ReliableStorage<RecommendationHistory>;

  constructor(private readonly state: vscode.Memento) {
    this.rating = new ReliableStorage(state, 'codeforcesTrainer.ratingSnapshot.v1');
    this.submissions = new ReliableStorage(state, 'codeforcesTrainer.submissionIndex.v1');
    this.plan = new ReliableStorage(state, 'codeforcesTrainer.trainingPlan.v1');
    this.reviews = new ReliableStorage(state, 'codeforcesTrainer.reviews.v1');
    this.bindings = new ReliableStorage(state, 'codeforcesTrainer.sourceBindings.v1');
    this.virtual = new ReliableStorage(state, 'codeforcesTrainer.virtualContest.v1');
    this.registrations = new ReliableStorage(state, 'codeforcesTrainer.contestRegistrations.v1');
    this.task = new ReliableStorage(state, 'codeforcesTrainer.submissionTask.v1');
    this.wrongProblems = new ReliableStorage(state, 'codeforcesTrainer.wrongProblems.v1');
    this.recommendationHistory = new ReliableStorage(state, 'codeforcesTrainer.recommendationHistory.v1');
  }

  getRecommendations(): RecommendationSet | undefined { return this.state.get<RecommendationSet>(RECOMMENDATIONS_KEY); }
  async saveRecommendations(value: RecommendationSet): Promise<void> { await this.state.update(RECOMMENDATIONS_KEY, value); }
  async clearRecommendations(): Promise<void> { await this.state.update(RECOMMENDATIONS_KEY, undefined); }
  getRecommendationHistory(): RecommendationHistory | undefined { return this.recommendationHistory.read(); }
  async saveRecommendationHistory(history: RecommendationHistory): Promise<void> { await this.recommendationHistory.save(history); }

  getProfile(): AbilityProfile | undefined {
    return this.rating.read()?.profile ?? this.state.get<AbilityProfile>(PROFILE_KEY) ?? this.state.get<AbilityProfile>(LEGACY_PROFILE_KEY);
  }
  async saveProfile(profile: AbilityProfile): Promise<void> { await this.state.update(PROFILE_KEY, profile); }
  getRatingHistory(): RatingHistory | undefined {
    return this.rating.read()?.history ?? this.state.get<RatingHistory>(RATING_HISTORY_KEY);
  }
  async saveRatingState(profile: AbilityProfile, history: RatingHistory): Promise<void> {
    // One validated snapshot replaces the previous non-atomic pair of writes.
    await this.rating.save({ profile, history });
    await this.state.update(PROFILE_KEY, profile);
    await this.state.update(RATING_HISTORY_KEY, history);
  }

  getSubmissionIndex(): SubmissionIndex | undefined { return this.submissions.read(); }
  async saveSubmissionIndex(index: SubmissionIndex): Promise<void> { await this.submissions.save(index); }

  getTrainingPlan(): TrainingPlan | undefined { return this.plan.read(); }
  async saveTrainingPlan(plan: TrainingPlan | undefined): Promise<void> {
    if (plan) await this.plan.save(plan);
    else await this.plan.clear();
  }
  getReviews(): Record<string, ReviewEntry> { return this.reviews.read() ?? {}; }
  async saveReviews(reviews: Record<string, ReviewEntry>): Promise<void> { await this.reviews.save(reviews); }
  getWrongProblemBook(): WrongProblemBook | undefined { return this.wrongProblems.read(); }
  async saveWrongProblemBook(book: WrongProblemBook): Promise<void> { await this.wrongProblems.save(book); }
  getSourceBindings(): Record<string, SourceBinding> { return this.bindings.read() ?? {}; }
  async saveSourceBindings(bindings: Record<string, SourceBinding>): Promise<void> { await this.bindings.save(bindings); }
  getVirtualContest(): VirtualContest | undefined { return this.virtual.read(); }
  async saveVirtualContest(contest: VirtualContest | undefined): Promise<void> {
    if (contest) await this.virtual.save(contest);
    else await this.virtual.clear();
  }
  getContestRegistrations(): ContestRegistration[] { return this.registrations.read() ?? []; }
  async saveContestRegistration(registration: ContestRegistration): Promise<void> {
    const entries = this.getContestRegistrations().filter(item => !(item.handle === registration.handle && item.contestId === registration.contestId && item.mode === registration.mode));
    await this.registrations.save([...entries, registration].slice(-100));
  }
  async removeContestRegistration(contestId: number, handle: string, mode: ContestRegistration['mode']): Promise<void> {
    const entries = this.getContestRegistrations();
    const remaining = entries.filter(item => !(item.handle === handle && item.contestId === contestId && item.mode === mode));
    if (remaining.length !== entries.length) await this.registrations.save(remaining);
  }
  getSubmissionTask(): SubmissionTask | undefined { return this.task.read(); }
  async saveSubmissionTask(task: SubmissionTask | undefined): Promise<void> {
    if (task) await this.task.save(task);
    else await this.task.clear();
  }

  getDocument(id: string): ProblemDocument | undefined {
    return this.state.get<Record<string, ProblemDocument>>(DOCUMENTS_KEY, {})[id];
  }
  async saveDocument(document: ProblemDocument): Promise<void> {
    const documents = this.state.get<Record<string, ProblemDocument>>(DOCUMENTS_KEY, {});
    const key = `${document.key.contestId}/${document.key.index}`;
    // Delete first so refreshes update LRU order rather than retaining original insertion order.
    delete documents[key];
    documents[key] = { ...document, cachedAt: document.cachedAt ?? Date.now() };
    const entries = Object.entries(documents);
    await this.state.update(DOCUMENTS_KEY, Object.fromEntries(entries.slice(-24)));
  }
}
