import { Contest, ContestRatingChange, ContestStandings, CfUser, Problem, ProblemsetResult, Submission } from '../types';
import { USER_AGENT } from '../config';
import { PersistentCache } from '../services/persistentCache';
import { fetchWithRetry } from '../services/networkRequest';
import { codeforcesFetch } from '../services/codeforcesFetch';

interface ApiEnvelope<T> { status: 'OK' | 'FAILED'; result?: T; comment?: string }
interface CacheEntry<T> { expiresAt: number; value: T }

export class CodeforcesApi {
  private queue: Promise<unknown> = Promise.resolve();
  private lastRequestAt = 0;
  private readonly cache = new Map<string, CacheEntry<unknown>>();
  private readonly offlineSources = new Map<string, number>();

  constructor(private readonly persistent?: PersistentCache) {}

  get offlineNotice(): string {
    if (!this.offlineSources.size) return '';
    const sources = [...this.offlineSources].map(([name, savedAt]) => `${name}（缓存于 ${new Date(savedAt).toLocaleString('zh-CN')}）`);
    return `部分数据来自离线缓存：${sources.join('、')}`;
  }

  private async persistentRequest<T>(name: string, maxAgeMs: number, loader: () => Promise<T>): Promise<T> {
    if (!this.persistent) return loader();
    const result = await this.persistent.freshOrStale(name, maxAgeMs, loader);
    if (result.stale) this.offlineSources.set(name, result.savedAt);
    else this.offlineSources.delete(name);
    return result.value;
  }

  private async request<T>(method: string, params: Record<string, string | number | boolean>, cacheMs = 0): Promise<T> {
    const cacheKey = `${method}?${JSON.stringify(params)}`;
    const cached = this.cache.get(cacheKey) as CacheEntry<T> | undefined;
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    const operation = this.queue.then(async () => {
      const wait = Math.max(0, 2100 - (Date.now() - this.lastRequestAt));
      if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
      this.lastRequestAt = Date.now();
      const url = new URL(`https://codeforces.com/api/${method}`);
      Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, String(value)));
      let response: Response;
      try {
        response = await fetchWithRetry(url.toString(), {
          headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }
        }, { fetchImpl: codeforcesFetch, timeoutMs: 20_000 });
      } catch (error) {
        throw new Error(`无法连接 Codeforces：${error instanceof Error ? error.message : String(error)}`);
      }
      if (!response.ok) throw new Error(`Codeforces API 返回 HTTP ${response.status}，请稍后重试。`);
      const body = await response.json() as ApiEnvelope<T>;
      if (body.status !== 'OK' || body.result === undefined) throw new Error(`Codeforces API：${body.comment ?? '未知错误'}`);
      return body.result;
    });
    this.queue = operation.catch(() => undefined);
    const result = await operation;
    if (cacheMs > 0) this.cache.set(cacheKey, { value: result, expiresAt: Date.now() + cacheMs });
    return result;
  }

  getProblemset(): Promise<ProblemsetResult> {
    return this.persistentRequest('problemset', 30 * 60_000, () => this.request<ProblemsetResult>('problemset.problems', {}, 30 * 60_000));
  }

  getContests(force = false): Promise<Contest[]> {
    return this.persistentRequest('contests', force ? -1 : 5 * 60_000, () => this.request<Contest[]>('contest.list', { gym: false }, force ? 0 : 5 * 60_000));
  }

  async getUpcomingContests(count: number, force = false): Promise<Contest[]> {
    const contests = await this.getContests(force);
    return contests.filter(contest => contest.phase === 'BEFORE' && contest.startTimeSeconds)
      .sort((a, b) => (a.startTimeSeconds ?? 0) - (b.startTimeSeconds ?? 0)).slice(0, count);
  }

  async getContestProblems(contestId: number, force = false): Promise<Problem[]> {
    if (!Number.isInteger(contestId) || contestId <= 0) throw new Error('无效的比赛 ID。');
    const problemset = await this.getProblemset().catch(() => undefined);
    const catalogProblems = problemset?.problems.filter(problem => problem.contestId === contestId) ?? [];
    if (catalogProblems.length) return catalogProblems.sort((a, b) => a.index.localeCompare(b.index, undefined, { numeric: true }));
    const result = await this.getContestStandings(contestId, force);
    if (!result.problems.length) throw new Error(`比赛 ${contestId} 暂无可用题目。`);
    return result.problems.map(problem => ({ ...problem, contestId }));
  }

  getContestStandings(contestId: number, force = false): Promise<ContestStandings> {
    if (!Number.isInteger(contestId) || contestId <= 0) return Promise.reject(new Error('无效的比赛 ID。'));
    return this.persistentRequest(`contest-standings-${contestId}`, force ? -1 : 30 * 60_000, () =>
      this.request<ContestStandings>('contest.standings', { contestId }, force ? 0 : 30 * 60_000)
    );
  }

  getContestRatingChanges(contestId: number): Promise<ContestRatingChange[]> {
    if (!Number.isInteger(contestId) || contestId <= 0) return Promise.reject(new Error('无效的比赛 ID。'));
    return this.persistentRequest(`contest-rating-changes-${contestId}`, 24 * 60 * 60_000, () =>
      this.request<ContestRatingChange[]>('contest.ratingChanges', { contestId }, 24 * 60 * 60_000)
    );
  }

  async getUser(handle: string): Promise<CfUser> {
    const users = await this.persistentRequest(`user-${handle.toLowerCase()}`, 60_000, () => this.request<CfUser[]>('user.info', { handles: handle }, 60_000));
    if (!users[0]) throw new Error(`未找到用户 ${handle}`);
    return users[0];
  }

  async getUsers(handles: readonly string[]): Promise<CfUser[]> {
    const unique = [...new Set(handles.map(handle => handle.trim()).filter(Boolean))];
    const users: CfUser[] = [];
    for (let from = 0; from < unique.length; from += 500) {
      const chunk = unique.slice(from, from + 500);
      users.push(...await this.request<CfUser[]>('user.info', { handles: chunk.join(',') }, 10 * 60_000));
    }
    return users;
  }

  getSubmissions(handle: string, count: number): Promise<Submission[]> {
    return this.persistentRequest(`submissions-${handle.toLowerCase()}-${count}`, -1, () => this.request<Submission[]>('user.status', { handle, from: 1, count }));
  }

  clearCache(): void { this.cache.clear(); }
}
