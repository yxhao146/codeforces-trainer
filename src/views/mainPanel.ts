import * as vscode from 'vscode';
import { CodeforcesApi } from '../api/codeforcesApi';
import { BrowserBridgeServer } from '../browser/bridgeServer';
import { config } from '../config';
import { AbilityProvider } from '../providers/abilityProvider';
import { ContestsProvider } from '../providers/contestsProvider';
import { RecommendationsProvider } from '../providers/recommendationsProvider';
import { buildMonthlyHeatmaps } from '../services/heatmapService';
import { formatRatingOffset } from '../services/ratingRange';
import { StorageService } from '../services/storageService';
import { SubmissionService } from '../services/submissionService';
import { buildWrongProblemList } from '../services/wrongProblemService';
import { ContestRatingChange, MonthlyHeatmapStats, Problem, VirtualContestPerformance } from '../types';
import { ContestPhaseFilter, searchContests } from '../services/contestCatalog';
import { ProblemPanel } from './problemPanel';
import { ContestRegistrationSync } from '../services/contestRegistrationSync';
import { officialContestStartIsDue, officialProblemStatuses, registeredOfficialContests } from '../services/officialContests';
import { createLiveContest } from '../services/virtualContest';
import { estimateOfficialPerformance } from '../services/virtualPerformance';

export interface MainPanelDependencies {
  api: CodeforcesApi; storage: StorageService; contestsProvider: ContestsProvider;
  recommendationsProvider: RecommendationsProvider; abilityProvider: AbilityProvider; browser: BrowserBridgeServer;
  submission: SubmissionService; registrationSync: ContestRegistrationSync;
}
type DashboardCommand = 'refreshContests' | 'refreshRecommendations' | 'configureRecommendationRating' | 'clearRecommendations' | 'refreshAbilities' | 'setHandle' | 'setSession' | 'importSessionClipboard' | 'copyBrowserToken' | 'browserStatus' | 'clearSession' | 'openSubmissionPage' | 'runRatingBacktest' | 'startVirtualContest' | 'refreshVirtualPerformance' | 'refreshContestSubmissions';
type DashboardMessage =
  | { type: 'ready' } | { type: 'command'; command: DashboardCommand }
  | { type: 'openProblem'; problem: Problem; officialLive?: boolean } | { type: 'openContest'; contestId: number }
  | { type: 'refreshHeatmaps' } | { type: 'refreshOfficialPerformance'; contestId: number } | { type: 'refreshRecommendations'; goal: string; useAI: boolean }
  | { type: 'search'; requestId: number; query: string; minRating: string; maxRating: string }
  | { type: 'searchContests'; requestId: number; query: string; phase: ContestPhaseFilter }
  | { type: 'contestAction'; action: 'register' | 'virtual' | 'live'; contestId: number }
  | { type: 'markIncomplete'; id: string }
  | { type: 'replaceRecommendation'; id: string }
  | { type: 'virtualAction'; action: 'complete' | 'next' | 'finish'; id?: string };
const dashboardCommands = new Set<DashboardCommand>(['refreshContests', 'refreshRecommendations', 'configureRecommendationRating', 'clearRecommendations', 'refreshAbilities', 'setHandle', 'setSession', 'importSessionClipboard', 'copyBrowserToken', 'browserStatus', 'clearSession', 'openSubmissionPage', 'runRatingBacktest', 'startVirtualContest', 'refreshVirtualPerformance', 'refreshContestSubmissions']);
function isProblem(value: unknown): value is Problem {
  if (!value || typeof value !== 'object') return false;
  const problem = value as Partial<Problem>;
  return Number.isInteger(problem.contestId) && typeof problem.index === 'string' && /^[A-Za-z]\d*$/.test(problem.index)
    && typeof problem.name === 'string' && Array.isArray(problem.tags) && problem.tags.every(tag => typeof tag === 'string');
}

export class MainPanel {
  private static current: MainPanel | undefined;
  private readonly panel: vscode.WebviewPanel;
  private readonly disposables: vscode.Disposable[] = [];
  private heatmaps: MonthlyHeatmapStats | null = null;
  private heatmapsError = ''; private heatmapsLoading = false; private heatmapsHandle = ''; private heatmapsRequest = 0;
  private readonly officialProblemStates = new Map<number, { problems: Problem[]; error: string; loading: boolean }>();
  private readonly officialPerformanceStates = new Map<number, { performance?: VirtualContestPerformance; error: string; loading: boolean }>();
  private refreshingOfficialContests = false;
  static show(context: vscode.ExtensionContext, dependencies: MainPanelDependencies): MainPanel {
    if (this.current) {
      this.current.panel.reveal(vscode.ViewColumn.Active); ProblemPanel.closeInactiveSources(); this.current.postState(); this.current.syncRegistrations(); void this.current.loadOfficialProblems(); void this.current.loadOfficialPerformances(); void this.current.loadHeatmaps(); void this.current.deps.submission.refreshFromWebsite().catch(() => undefined); return this.current;
    }
    const instance = new MainPanel(context, dependencies); ProblemPanel.closeInactiveSources(); return instance;
  }
  private constructor(context: vscode.ExtensionContext, private readonly deps: MainPanelDependencies) {
    this.panel = vscode.window.createWebviewPanel('codeforcesTrainer.dashboard', 'Codeforces Trainer', vscode.ViewColumn.Active, {
      enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media')]
    });
    MainPanel.current = this; this.panel.iconPath = vscode.Uri.joinPath(context.extensionUri, 'media', 'icon.svg'); this.panel.webview.html = this.getHtml(context);
    const performanceTimer = setInterval(() => void this.loadOfficialPerformances(), 60_000);
    const contestTimer = setInterval(() => void this.refreshOfficialContestState(), 15_000);
    this.disposables.push(
      this.deps.contestsProvider.onDidChangeTreeData(() => { this.postState(); void this.loadOfficialProblems(); void this.loadOfficialPerformances(); }), this.deps.recommendationsProvider.onDidChangeTreeData(() => this.postState()),
      this.deps.abilityProvider.onDidChangeTreeData(() => this.postState()), this.deps.browser.onDidChangeConnection(() => this.postState()),
      vscode.workspace.onDidChangeConfiguration(event => {
        if (!event.affectsConfiguration('codeforcesTrainer')) return;
        if (event.affectsConfiguration('codeforcesTrainer.handle') || event.affectsConfiguration('codeforcesTrainer.submissionLimit')) {
          this.heatmapsRequest += 1; this.heatmapsHandle = ''; this.heatmaps = null; this.heatmapsError = ''; this.heatmapsLoading = false; this.postState(); void this.loadOfficialProblems(); void this.loadHeatmaps();
        } else this.postState();
      }),
      this.panel.webview.onDidReceiveMessage((message: DashboardMessage) => { void this.handleMessage(message); }),
      { dispose: () => { clearInterval(performanceTimer); clearInterval(contestTimer); } },
      this.panel.onDidDispose(() => { this.heatmapsRequest += 1; if (MainPanel.current === this) MainPanel.current = undefined; this.disposables.forEach(item => item.dispose()); })
    );
    this.postState(); this.syncRegistrations(); void this.loadOfficialProblems(); void this.loadOfficialPerformances(); void this.loadHeatmaps(); void this.deps.submission.refreshFromWebsite().catch(() => undefined);
  }
  private syncRegistrations(): void {
    void this.deps.registrationSync.sync(config.handle).catch(() => undefined).then(() => { this.postState(); void this.loadOfficialProblems(); void this.loadOfficialPerformances(); });
  }
  private officialContests() {
    return registeredOfficialContests(this.deps.contestsProvider.allItems, this.deps.storage.getContestRegistrations(), config.handle);
  }
  private async refreshOfficialContestState(now = Date.now()): Promise<void> {
    if (this.refreshingOfficialContests) return;
    this.refreshingOfficialContests = true;
    try {
      if (this.officialContests().some(({ contest }) => officialContestStartIsDue(contest, now))) {
        await this.deps.contestsProvider.refresh(true, false);
        return;
      }
      await this.loadOfficialProblems(false, true);
    } finally {
      this.refreshingOfficialContests = false;
    }
  }
  private async loadOfficialProblems(force = false, retryFailed = false): Promise<void> {
    for (const { contest } of this.officialContests()) {
      if (contest.phase === 'BEFORE') continue;
      const current = this.officialProblemStates.get(contest.id);
      if (current?.loading || !force && current && (current.problems.length > 0
        || current.error && (!retryFailed || contest.phase !== 'CODING'))) continue;
      this.officialProblemStates.set(contest.id, { problems: current?.problems ?? [], error: '', loading: true });
      this.postState();
      try {
        const problems = await this.deps.api.getContestProblems(contest.id, force || contest.phase === 'CODING');
        this.officialProblemStates.set(contest.id, { problems, error: '', loading: false });
      } catch (error) {
        this.officialProblemStates.set(contest.id, { problems: current?.problems ?? [], error: error instanceof Error ? error.message : String(error), loading: false });
      }
      this.postState();
    }
  }
  private async loadOfficialPerformances(force = false, contestId?: number): Promise<void> {
    const handle = config.handle;
    if (!handle) return;
    for (const { contest, rated } of this.officialContests()) {
      if (contest.phase !== 'CODING' || contestId !== undefined && contest.id !== contestId) continue;
      const current = this.officialPerformanceStates.get(contest.id);
      if (current?.loading || !force && current?.performance && Date.now() - current.performance.calculatedAt < 60_000) continue;
      this.officialPerformanceStates.set(contest.id, { performance: current?.performance, error: '', loading: true });
      this.postState();
      try {
        const [submissions, standings, user] = await Promise.all([
          this.deps.api.getSubmissions(handle, config.submissionLimit),
          this.deps.api.getContestStandings(contest.id, true),
          this.deps.api.getUser(handle)
        ]);
        let ratingChanges: ContestRatingChange[] = [];
        if (rated !== false) {
          const handles = standings.rows.filter(row => row.party.participantType === 'CONTESTANT' && !row.party.ghost && row.rank > 0)
            .flatMap(row => row.party.members.map(member => member.handle));
          const users = await this.deps.api.getUsers(handles);
          const ratings = new Map(users.map(item => [item.handle.toLocaleLowerCase(), item.rating] as const));
          ratingChanges = standings.rows.flatMap(row => row.party.members.flatMap(member => {
            const rating = ratings.get(member.handle.toLocaleLowerCase());
            return rating === undefined ? [] : [{ contestId: contest.id, handle: member.handle, rank: row.rank, oldRating: rating, newRating: rating }];
          }));
        }
        const problems = standings.problems.map(problem => ({ ...problem, contestId: contest.id }));
        const performance = estimateOfficialPerformance(createLiveContest(handle, contest, problems), submissions, standings, ratingChanges, user.rating ?? config.defaultRating, handle);
        if (rated === false) {
          performance.ratingBefore = user.rating ?? config.defaultRating;
          performance.ratingAfter = performance.ratingBefore;
          performance.ratingDelta = 0;
          performance.ratingNote = '打星参赛不影响 Rating；仅展示当前得分和排名。';
        } else if (rated === undefined) performance.ratingNote = `报名类型未确认。${performance.ratingNote ?? ''}`;
        this.officialPerformanceStates.set(contest.id, { performance, error: '', loading: false });
      } catch (error) {
        this.officialPerformanceStates.set(contest.id, { performance: current?.performance, error: error instanceof Error ? error.message : String(error), loading: false });
      }
      this.postState();
    }
  }
  private async handleMessage(message: DashboardMessage): Promise<void> {
    try {
      if (!message || typeof message !== 'object') return;
      if (message.type === 'ready') { this.postState(); this.syncRegistrations(); void this.loadOfficialProblems(); void this.loadOfficialPerformances(); await this.loadHeatmaps(); return; }
      if (message.type === 'refreshHeatmaps') { await this.loadHeatmaps(true); return; }
      if (message.type === 'refreshOfficialPerformance') {
        if (Number.isInteger(message.contestId)) await this.loadOfficialPerformances(true, message.contestId);
        return;
      }
      if (message.type === 'refreshRecommendations') {
        if (typeof message.goal !== 'string' || typeof message.useAI !== 'boolean') return;
        await vscode.commands.executeCommand('codeforcesTrainer.refreshRecommendations', { goal: message.goal, useAI: message.useAI });
        this.postState(); await this.panel.webview.postMessage({ type: 'commandFinished', command: 'refreshRecommendations' }); return;
      }
      if (message.type === 'command') {
        if (!dashboardCommands.has(message.command)) return;
        await vscode.commands.executeCommand(`codeforcesTrainer.${message.command}`);
        if (message.command === 'refreshContests') {
          await this.loadOfficialProblems(true);
          await this.loadOfficialPerformances(true);
        }
        this.postState();
        await this.panel.webview.postMessage({ type: 'commandFinished', command: message.command }); return;
      }
      if (message.type === 'openProblem') {
        if (isProblem(message.problem)) await vscode.commands.executeCommand('codeforcesTrainer.openProblem', message.problem, message.officialLive ? { area: 'contest', live: true } : undefined);
        return;
      }
      if (message.type === 'openContest') { if (Number.isInteger(message.contestId)) await vscode.env.openExternal(vscode.Uri.parse(`https://codeforces.com/contest/${message.contestId}`)); return; }
      if (message.type === 'contestAction') {
        if (!Number.isInteger(message.contestId) || !['register', 'virtual', 'live'].includes(message.action)) return;
        const command = message.action === 'register' ? 'registerContest' : message.action === 'virtual' ? 'startOfficialVirtualContest' : 'enterLiveContest';
        await vscode.commands.executeCommand(`codeforcesTrainer.${command}`, message.contestId); this.postState();
        await this.panel.webview.postMessage({ type: 'commandFinished', command }); return;
      }
      if (message.type === 'markIncomplete') { if (typeof message.id === 'string') await vscode.commands.executeCommand('codeforcesTrainer.markIncomplete', message.id); this.postState(); return; }
      if (message.type === 'replaceRecommendation') { if (typeof message.id === 'string') await vscode.commands.executeCommand('codeforcesTrainer.replaceRecommendation', message.id); this.postState(); return; }
      if (message.type === 'virtualAction') { if (['complete', 'next', 'finish'].includes(message.action)) await vscode.commands.executeCommand('codeforcesTrainer.virtualAction', { action: message.action, id: message.id }); this.postState(); return; }
      if (message.type === 'search') await this.search(message);
      if (message.type === 'searchContests') await this.searchContestCatalog(message);
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      if (message.type === 'search') await this.panel.webview.postMessage({ type: 'searchError', requestId: message.requestId, message: text });
      else if (message.type === 'searchContests') await this.panel.webview.postMessage({ type: 'contestSearchError', requestId: message.requestId, message: text });
      else { vscode.window.showErrorMessage(text); await this.panel.webview.postMessage({ type: 'commandFinished', command: message.type === 'command' ? message.command : '' }); }
    }
  }
  private async loadHeatmaps(force = false): Promise<void> {
    const handle = config.handle;
    if (!handle) { this.heatmapsRequest += 1; this.heatmapsHandle = ''; this.heatmaps = null; this.heatmapsError = ''; this.heatmapsLoading = false; this.postState(); return; }
    if (this.heatmapsLoading || (!force && this.heatmapsHandle === handle)) return;
    const request = ++this.heatmapsRequest; this.heatmapsHandle = handle; this.heatmapsLoading = true; this.heatmapsError = ''; this.postState();
    try {
      const submissions = await this.deps.api.getSubmissions(handle, config.submissionLimit);
      if (request !== this.heatmapsRequest) return;
      await this.deps.submission.syncSubmissions(submissions);
      this.heatmaps = buildMonthlyHeatmaps(handle, submissions);
    } catch (error) { if (request === this.heatmapsRequest) this.heatmapsError = error instanceof Error ? error.message : String(error); }
    finally { if (request === this.heatmapsRequest) { this.heatmapsLoading = false; this.postState(); } }
  }
  private async search(message: Extract<DashboardMessage, { type: 'search' }>): Promise<void> {
    const query = message.query.trim().toLocaleLowerCase(), minimum = this.parseRatingBound(message.minRating, '最低 Rating'), maximum = this.parseRatingBound(message.maxRating, '最高 Rating');
    if (!query && minimum === undefined && maximum === undefined) throw new Error('请输入题号、题名或标签，或填写 Rating 范围。');
    if (minimum !== undefined && maximum !== undefined && minimum > maximum) throw new Error('最低 Rating 不能高于最高 Rating。');
    await this.panel.webview.postMessage({ type: 'searchStarted', requestId: message.requestId });
    const problemset = await this.deps.api.getProblemset(), compactQuery = query.replace('/', '');
    const matches = problemset.problems.filter(problem => {
      if (problem.contestId === undefined || problem.problemsetName) return false;
      if ((minimum !== undefined || maximum !== undefined) && problem.rating === undefined) return false;
      if (minimum !== undefined && problem.rating! < minimum || maximum !== undefined && problem.rating! > maximum) return false;
      if (!query) return true;
      const id = `${problem.contestId}${problem.index}`.toLocaleLowerCase();
      return id.includes(compactQuery) || problem.name.toLocaleLowerCase().includes(query) || problem.tags.some(tag => tag.toLocaleLowerCase().includes(query));
    }).sort((a, b) => {
      const aId = `${a.contestId}${a.index}`.toLocaleLowerCase(), bId = `${b.contestId}${b.index}`.toLocaleLowerCase();
      const aExact = Number(Boolean(compactQuery && aId === compactQuery)), bExact = Number(Boolean(compactQuery && bId === compactQuery));
      return bExact - aExact || (b.contestId ?? 0) - (a.contestId ?? 0) || a.index.localeCompare(b.index);
    });
    await this.panel.webview.postMessage({ type: 'searchResults', requestId: message.requestId, items: matches.slice(0, 100), total: matches.length });
  }
  private async searchContestCatalog(message: Extract<DashboardMessage, { type: 'searchContests' }>): Promise<void> {
    if (typeof message.query !== 'string' || !['ALL', 'BEFORE', 'CODING', 'PENDING_SYSTEM_TEST', 'SYSTEM_TEST', 'FINISHED'].includes(message.phase)) return;
    await this.panel.webview.postMessage({ type: 'contestSearchStarted', requestId: message.requestId });
    if (!this.deps.contestsProvider.allItems.length) await this.deps.contestsProvider.refresh(true);
    if (!this.deps.contestsProvider.allItems.length && this.deps.contestsProvider.errorMessage) throw new Error(this.deps.contestsProvider.errorMessage);
    const matches = searchContests(this.deps.contestsProvider.allItems, message.query, message.phase);
    await this.panel.webview.postMessage({ type: 'contestSearchResults', requestId: message.requestId, items: matches.slice(0, 100), total: matches.length });
  }
  private parseRatingBound(raw: string, label: string): number | undefined {
    if (!raw.trim()) return undefined;
    const value = Number(raw); if (!Number.isInteger(value) || value < 0 || value > 5000) throw new Error(`${label}应为 0～5000 之间的整数。`); return value;
  }
  private postState(): void {
    void this.panel.webview.postMessage({ type: 'state', state: {
      handle: config.handle, recommendations: this.deps.storage.getRecommendations() ?? null, plan: this.deps.storage.getTrainingPlan() ?? null,
      profile: this.deps.storage.getProfile() ?? null, contests: this.deps.contestsProvider.items, contestsError: this.deps.contestsProvider.errorMessage,
      browserConnected: this.deps.browser.connected, heatmaps: this.heatmaps, heatmapsError: this.heatmapsError, heatmapsLoading: this.heatmapsLoading,
      ratingRange: `${formatRatingOffset(config.recommendationLowerOffset)} ～ ${formatRatingOffset(config.recommendationUpperOffset)}`,
      aiRecommendationEnabled: config.recommendationAiEnabled, recommendationGoal: config.recommendationGoal,
      virtualContest: this.deps.storage.getVirtualContest() ?? null, contestRegistrations: this.deps.storage.getContestRegistrations(), offlineNotice: this.deps.api.offlineNotice,
      officialContests: this.officialContests().map(({ contest, rated }) => ({ contest, rated, ...this.officialProblemStates.get(contest.id), ...this.officialPerformanceStates.get(contest.id) })),
      officialProblemStatuses: officialProblemStatuses(this.deps.storage.getSubmissionIndex()),
      wrongProblems: buildWrongProblemList(config.handle, this.deps.storage.getSubmissionIndex(), this.deps.storage.getWrongProblemBook()),
      submissionTask: this.deps.storage.getSubmissionTask() ?? null
    } });
  }
  private getHtml(context: vscode.ExtensionContext): string {
    const script = this.panel.webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'media', 'main.js'));
    const style = this.panel.webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'media', 'main.css'));
    return `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src ${this.panel.webview.cspSource}; img-src ${this.panel.webview.cspSource} https: data:; style-src ${this.panel.webview.cspSource}; script-src ${this.panel.webview.cspSource}; font-src ${this.panel.webview.cspSource};"><link rel="stylesheet" href="${style}"><title>Codeforces Trainer</title></head><body><div class="app-shell">
<header class="topbar"><div class="brand"><span class="brand-mark">C</span><span>Codeforces <strong>Trainer</strong></span></div><div class="topbar-actions"><button class="connection" data-command="browserStatus"><span id="connection-dot" class="status-dot"></span><span id="connection-label">检查连接</span></button><button class="account" data-command="setHandle"><span>◎</span><span id="handle-label">设置 Handle</span></button></div></header>
<main><section class="hero"><div><p class="eyebrow">YOUR NEXT ACCEPTED</p><h1>训练，不止于 AC。</h1><p class="hero-copy">完整历史、可验证画像、可执行计划，以及从样例到复盘的训练闭环。</p></div></section><div id="offline-notice" class="offline-notice" hidden></div>
<section class="search-card"><div class="search-heading"><span class="section-icon">⌕</span><div><h2>搜索题目</h2><p>按题号、题名或算法标签查找，可叠加 Rating 范围</p></div></div><form id="search-form"><input id="search-query" type="search" autocomplete="off" placeholder="例如：1900A、binary search、dp"><input id="min-rating" type="number" min="0" max="5000" placeholder="最低 Rating"><span>—</span><input id="max-rating" type="number" min="0" max="5000" placeholder="最高 Rating"><button class="primary" type="submit">搜索</button></form><div id="search-results" class="search-results" hidden></div></section>
<section class="stats-grid"><article class="stat-card"><span class="stat-label">训练总 Rating</span><strong id="stat-rating">—</strong><span id="stat-handle" class="stat-note">刷新能力画像后生成</span></article><article class="stat-card"><span class="stat-label">错题单</span><strong id="stat-wrong-count">0</strong><span class="stat-note">提交未 AC / 手动未完成</span></article><article class="stat-card"><span class="stat-label">已分析标签</span><strong id="stat-tags">0</strong><span class="stat-note">全 verdict + 时间衰减</span></article><article class="stat-card accent"><span class="stat-label">下一场比赛</span><strong id="stat-contest">—</strong><span id="stat-contest-name" class="stat-note">暂无比赛信息</span></article></section>
<section class="heatmap-section"><div class="heatmap-section-header"><div><p class="section-kicker">LAST 30 DAYS</p><h2>练习热力图</h2><p id="heatmap-summary" class="section-description">读取最近提交后生成近 30 天统计</p></div><button id="heatmap-refresh" class="icon-button" data-refresh-heatmaps>↻</button></div><div class="heatmap-grid"><article class="panel heatmap-panel"><div class="heatmap-panel-header"><div><h3>每日 AC 题数</h3><p>同一题当天重复 AC 只计一次</p></div><span class="heatmap-range" id="activity-range"></span></div><div id="activity-heatmap" class="heatmap-calendar"></div><div class="heatmap-legend activity-legend"><span>少</span><i class="heat-cell level-0"></i><i class="heat-cell level-1"></i><i class="heat-cell level-2"></i><i class="heat-cell level-3"></i><i class="heat-cell level-4"></i><span>多</span></div></article><article class="panel heatmap-panel"><div class="heatmap-panel-header"><div><h3>每日最高 Rating</h3><p>按当天 AC 题目的最高难度着色</p></div><span class="heatmap-range" id="rating-range-dates"></span></div><div id="rating-heatmap" class="heatmap-calendar"></div><div class="heatmap-legend rating-legend"><span><i class="rating-newbie"></i>&lt;1200</span><span><i class="rating-pupil"></i>1200</span><span><i class="rating-specialist"></i>1400</span><span><i class="rating-expert"></i>1600</span><span><i class="rating-candidate-master"></i>1900</span><span><i class="rating-master"></i>2100</span><span><i class="rating-grandmaster"></i>2400+</span></div></article></div></section>
<section class="panel virtual-panel"><div class="panel-header"><div><p class="section-kicker">CONTEST CENTER</p><h2>比赛中心</h2><p class="section-description">搜索 Codeforces 比赛，参加官网虚拟赛或真实 Div 比赛；每次提交都需确认</p></div><button class="secondary compact" data-command="startVirtualContest">训练题模拟赛</button></div><form id="contest-search-form" class="contest-search-form"><input id="contest-search-query" type="search" autocomplete="off" placeholder="比赛名称或 ID，例如 Div. 2、2000"><select id="contest-search-phase"><option value="ALL">全部阶段</option><option value="BEFORE">未开赛</option><option value="CODING">进行中</option><option value="FINISHED">已结束（可虚拟参赛）</option></select><button class="primary" type="submit">搜索比赛</button></form><div id="contest-search-results" class="contest-search-results" hidden></div><div id="official-contests" class="official-contests"></div><div id="virtual-content"></div></section>
<div class="dashboard-grid"><section class="panel recommendations-panel"><div class="panel-header"><div><p class="section-kicker">SEVEN DAY PLAN</p><h2>七日训练</h2></div><button class="icon-button" data-refresh-recommendations>↻</button></div><button class="rating-range" data-command="configureRecommendationRating"><span>推荐范围</span><strong id="rating-range">—</strong><span class="edit-label">点击修改</span></button><div class="recommendation-preferences"><label class="ai-switch"><input id="ai-recommendation" type="checkbox"><span>AI 优化</span></label><input id="recommendation-goal" maxlength="200" placeholder="训练目标（可选）"><button class="secondary compact" data-refresh-recommendations>生成新计划</button></div><p class="ai-recommendation-note">AI 只接收能力摘要、候选题和复盘类型，不接收完整私密笔记。</p><div id="recommendation-meta" class="panel-meta"></div><div id="recommendation-fallback" class="recommendation-fallback" hidden></div><div id="recommendation-list" class="recommendation-list"></div><div class="panel-footer"><span>新计划只由手动刷新生成</span><button class="text-button danger" data-command="clearRecommendations">清空计划</button></div></section>
<aside class="panel contests-panel"><div class="panel-header"><div><p class="section-kicker">UPCOMING</p><h2>近期比赛</h2></div><button class="icon-button" data-command="refreshContests">↻</button></div><div id="contest-list" class="contest-list"></div></aside></div>
<section class="panel wrong-panel"><div class="panel-header"><div><p class="section-kicker">WRONG PROBLEMS</p><h2>错题单 <span id="wrong-count" class="title-badge">0</span></h2><p class="section-description">提交未 AC 与手动未完成统一归集；新进入的题冷却 10 天后才能再次被推荐。</p></div></div><div id="wrong-list" class="wrong-list"></div></section>
<section class="panel abilities-panel"><div class="panel-header"><div><p class="section-kicker">ABILITY RATING V4</p><h2>能力画像 <span id="ability-total" class="title-badge">总评 —</span></h2><p id="ability-summary" class="section-description">全评测结果、工程质量与时间衰减</p></div><div class="button-row"><button class="secondary compact" data-command="runRatingBacktest">时间回测</button><button class="secondary compact" data-command="refreshAbilities">刷新画像</button></div></div><div id="ability-list" class="ability-list"></div><details id="rating-history" class="rating-history"><summary>最近逐题加减分</summary><div id="rating-event-list" class="rating-event-list"></div></details></section>
<details class="settings-panel"><summary><span>账号、提交与浏览器连接</span><span>展开设置</span></summary><div class="settings-content"><div><h3>Codeforces 账号</h3><p>设置用于 Rating、提交记录和评测状态的用户名。</p><button class="secondary compact" data-command="setHandle">设置 Handle</button></div><div><h3>浏览器辅助模式</h3><p>Cookie 始终留在浏览器。</p><div class="button-row"><button class="secondary compact" data-command="copyBrowserToken">复制桥接令牌</button><button class="secondary compact" data-command="browserStatus">检查连接</button></div></div><div><h3>网页与旧版会话</h3><p>可打开官方提交页，或配置旧 HTTP 回退通道。</p><div class="button-row"><button class="secondary compact" data-command="openSubmissionPage">网页提交</button><button class="secondary compact" data-command="setSession">设置会话</button><button class="secondary compact" data-command="importSessionClipboard">剪贴板导入</button><button class="text-button danger" data-command="clearSession">清除会话</button></div></div></div></details>
</main><footer>Codeforces Trainer 0.4.0 · 本地运行不是安全沙箱 · 提交前始终确认</footer></div><script src="${script}"></script></body></html>`;
  }
}
