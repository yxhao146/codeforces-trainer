import * as vscode from 'vscode';
import { CodeforcesApi } from '../api/codeforcesApi';
import { RegisterResult, WebsiteClient } from '../api/websiteClient';
import { config, DEEPSEEK_API_KEY_SECRET, DEEPL_API_KEY_SECRET, SESSION_SECRET_KEY } from '../config';
import { ContestsProvider } from '../providers/contestsProvider';
import { RecommendationsProvider } from '../providers/recommendationsProvider';
import { AbilityProvider } from '../providers/abilityProvider';
import { ProblemService } from '../services/problemService';
import { StorageService } from '../services/storageService';
import { TranslationService } from '../services/translationService';
import { SubmissionService } from '../services/submissionService';
import { buildRatingHistory, calculateRatingProfile } from '../services/abilityRating';
import { generateRecommendations, recommendationHistoryForHandle, recordRecommendationHistory } from '../services/recommendationService';
import { AI_RECOMMENDATION_CANDIDATE_COUNT, AI_RECOMMENDATION_COUNT, AI_RECOMMENDATION_GOAL_LIMIT, enhanceRecommendationsWithDeepSeek } from '../services/recommendationAi';
import { formatRatingOffset, parseRatingOffsets } from '../services/ratingRange';
import { Problem, ProblemArea, ProblemKey, RecommendationSet, ReviewEntry, problemId, problemUrl } from '../types';
import { ProblemPanel } from '../views/problemPanel';
import { BrowserBridgeServer } from '../browser/bridgeServer';
import { textLanguageForSubmission } from '../services/sourceEditor';
import { mergeSubmissionIndex, attemptedProblemIds, solvedProblemIds } from '../services/submissionIndex';
import { createTrainingPlan, replaceTrainingItem } from '../services/trainingPlan';
import { buildWrongProblemList, markWrongProblem } from '../services/wrongProblemService';
import { backtestRatingModel } from '../services/ratingBacktest';
import { emptyReview, upsertReview } from '../services/reviewService';
import { resolveSourceBinding, saveSourceBinding } from '../services/sourceBinding';
import { extractSamples, runLocalSamples } from '../services/localRunner';
import { advanceVirtualContest, contestAreaForProblem, createLiveContest, createOfficialVirtualContest, createVirtualContest, syncVirtualContestAccepted, virtualContestProblems } from '../services/virtualContest';
import { estimateVirtualPerformance } from '../services/virtualPerformance';
import { ContestRegistrationSync } from '../services/contestRegistrationSync';

interface Dependencies {
  api: CodeforcesApi; storage: StorageService; problems: ProblemService; translation: TranslationService;
  submission: SubmissionService; contestsProvider: ContestsProvider; recommendationsProvider: RecommendationsProvider;
  abilityProvider: AbilityProvider; browser: BrowserBridgeServer; website: WebsiteClient;
  registrationSync: ContestRegistrationSync;
}
const command = (id: string, handler: (...args: any[]) => unknown): vscode.Disposable =>
  vscode.commands.registerCommand(`codeforcesTrainer.${id}`, async (...args) => {
    try { return await handler(...args); }
    catch (error) { vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error)); }
  });
function isProblemKey(value: unknown): value is ProblemKey {
  return Boolean(value && typeof value === 'object' && 'contestId' in value && 'index' in value);
}
export function normalizeCookieInput(input: string): string {
  const raw = input.trim().replace(/^Cookie:\s*/i, '');
  if (!/[\t\r\n]/.test(raw)) return raw;
  const pairs = raw.split(/\r?\n/).map(line => line.split('\t')).filter(columns => {
    const name = columns[0]?.trim(), value = columns[1]?.trim();
    return Boolean(name && value && !/^(名称|Name)$/i.test(name) && /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name));
  }).map(columns => `${columns[0]!.trim()}=${columns[1]!.trim()}`);
  return pairs.length ? pairs.join('; ') : raw;
}

export function registerCommands(context: vscode.ExtensionContext, deps: Dependencies): void {
  const ensureHandle = async (): Promise<string> => {
    if (config.handle) return config.handle;
    const handle = await vscode.window.showInputBox({ title: '设置 Codeforces 用户名', prompt: '用于读取 Rating 和提交记录', ignoreFocusOut: true });
    if (!handle?.trim()) throw new Error('需要先设置 Codeforces Handle。');
    await vscode.workspace.getConfiguration('codeforcesTrainer').update('handle', handle.trim(), vscode.ConfigurationTarget.Global);
    return handle.trim();
  };
  const refreshAbility = async (handle: string, submissions: import('../types').Submission[]) => {
    const index = mergeSubmissionIndex(handle, submissions, deps.storage.getSubmissionIndex());
    await deps.storage.saveSubmissionIndex(index);
    const history = buildRatingHistory(handle, submissions, deps.storage.getRatingHistory());
    const profile = calculateRatingProfile(handle, history, Date.now(), {
      orderedTagPriority: config.orderedTagPriority, halfLifeDays: config.ratingHalfLifeDays
    });
    await deps.storage.saveRatingState(profile, history);
    deps.abilityProvider.refresh();
    return { index, profile };
  };
  const persistBinding = async (key: ProblemKey, document: vscode.TextDocument) => {
    const bindings = saveSourceBinding(deps.storage.getSourceBindings(), key, document.uri.toString(), config.language);
    await deps.storage.saveSourceBindings(bindings);
  };

  const openProblem = async (input?: Problem | ProblemKey, submissionContext: { area?: ProblemArea; live?: boolean } = {}): Promise<void> => {
    let key: ProblemKey;
    if (isProblemKey(input)) key = { contestId: Number(input.contestId), index: String(input.index).toUpperCase() };
    else {
      const text = await vscode.window.showInputBox({ title: '打开 Codeforces 题目', prompt: '例如 1900/A 或 1900A', placeHolder: '1900/A', validateInput: value => /^\d+\/?[A-Za-z]\d*$/i.test(value.trim()) ? undefined : '格式示例：1900/A' });
      if (!text) return;
      const match = text.trim().match(/^(\d+)\/?([A-Za-z]\d*)$/i)!;
      key = { contestId: Number(match[1]), index: match[2]!.toUpperCase() };
    }
    const area = submissionContext.area ?? contestAreaForProblem(deps.storage.getVirtualContest(), key);
    const document = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `加载 ${problemId(key)} 题面…`, cancellable: false }, () => deps.problems.loadDocument(key, area));
    const createSource = async () => vscode.workspace.openTextDocument({ language: textLanguageForSubmission(config.language), content: '' });
    // Kept explicit rather than hidden in a UI callback so every rebind updates durable state.
    const selectSource = async (current?: vscode.TextDocument): Promise<vscode.TextDocument | undefined> => {
      const selected = await (async () => {
        type SourceAction = 'current' | 'existing' | 'new';
        const items: Array<vscode.QuickPickItem & { action: SourceAction }> = [];
        if (current && (!current.isClosed || current.uri.scheme !== 'untitled')) items.push({ label: current.isClosed ? '$(refresh) 重新打开当前代码' : '$(file-code) 继续当前代码', description: current.uri.scheme === 'untitled' ? '未保存文档' : vscode.workspace.asRelativePath(current.uri), action: 'current' });
        items.push({ label: '$(folder-opened) 选择已有代码文件…', action: 'existing' }, { label: '$(new-file) 新建空白代码', action: 'new' });
        const action = await vscode.window.showQuickPick(items, { title: '选择右侧代码来源', ignoreFocusOut: true });
        if (!action) return undefined;
        if (action.action === 'new') return createSource();
        if (action.action === 'current' && current) return current.isClosed ? vscode.workspace.openTextDocument(current.uri) : current;
        const files = await vscode.window.showOpenDialog({ title: '选择要打开的代码文件', canSelectFiles: true, canSelectFolders: false, canSelectMany: false, filters: { '代码文件': ['c', 'cc', 'cpp', 'cxx', 'h', 'hh', 'hpp', 'py', 'java'], '所有文件': ['*'] } });
        return files?.[0] ? vscode.workspace.openTextDocument(files[0]) : undefined;
      })();
      if (selected) await persistBinding(key, selected);
      return selected;
    };
    let sourceDocument = vscode.window.activeTextEditor?.document;
    if (!sourceDocument) {
      const binding = resolveSourceBinding(deps.storage.getSourceBindings(), key);
      if (binding && vscode.Uri.parse(binding.uri).scheme !== 'untitled') {
        try { sourceDocument = await vscode.workspace.openTextDocument(vscode.Uri.parse(binding.uri)); }
        catch { vscode.window.showWarningMessage('上次绑定的源码路径不可用，请重新选择。'); }
      }
    }
    sourceDocument ??= await selectSource();
    if (!sourceDocument) return;
    await persistBinding(key, sourceDocument);
    await ProblemPanel.show(document, {
      translate: async problemKey => {
        const current = await deps.problems.loadDocument(problemKey);
        return deps.translation.translate(current, Boolean(current.translatedHtml));
      },
      submit: (problemKey, source) => deps.submission.submit(problemKey, source, submissionContext),
      createSource, chooseSource: selectSource,
      runSamples: async (problemKey, source) => {
        const current = await deps.problems.loadDocument(problemKey);
        return runLocalSamples({
          language: config.language, source: source.getText(), samples: extractSamples(current.originalHtml),
          timeoutMs: config.runnerTimeoutMs, commands: config.runnerCommands
        });
      },
      getReview: problemKey => deps.storage.getReviews()[problemId(problemKey)] ?? emptyReview(problemKey),
      saveReview: async (problemKey, review) => {
        const normalized: ReviewEntry = { ...review, problemId: problemId(problemKey) };
        await deps.storage.saveReviews(upsertReview(deps.storage.getReviews(), normalized));
      }
    }, sourceDocument, context.extensionUri);
  };

  const confirmReplaceActiveContest = async (): Promise<boolean> => {
    const active = deps.storage.getVirtualContest();
    if (!active || active.status !== 'running' || Date.now() >= active.endsAt) return true;
    const choice = await vscode.window.showWarningMessage('当前比赛仍在进行，切换后会结束插件中的当前比赛视图。', { modal: true }, '仍然切换');
    return choice === '仍然切换';
  };
  const loadContestProblems = async (contestId: number) => vscode.window.withProgress({
    location: vscode.ProgressLocation.Notification, title: `加载比赛 ${contestId} 的题目…`, cancellable: false
  }, () => deps.api.getContestProblems(contestId));
  const registerOnWebsite = async (contestId: number, mode: 'regular' | 'virtual', handle: string, rated = true): Promise<RegisterResult | undefined> => {
    if (!deps.browser.connected) {
      const choice = await vscode.window.showWarningMessage('官网参赛需要浏览器辅助扩展。也可以打开官网比赛页，登录后手动点击对应按钮。', '打开官网手动操作', '复制桥接令牌');
      if (choice === '打开官网手动操作') await vscode.env.openExternal(vscode.Uri.parse(`https://codeforces.com/contest/${contestId}`));
      if (choice === '复制桥接令牌') await deps.browser.copyToken();
      return undefined;
    }
    const title = mode === 'virtual' ? '正在开始 Codeforces 官网虚拟赛…' : rated ? '正在计分报名 Codeforces 真实比赛…' : '正在打星报名 Codeforces 真实比赛…';
    const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title, cancellable: false },
      () => deps.website.registerContest(contestId, mode, rated));
    if (mode === 'virtual' && result.alreadyRegistered && !result.resumed) throw new Error('官网已有该比赛的虚拟参赛记录，无法可靠恢复原开始时间。请在官网继续原虚拟赛，插件没有重置计时。');
    await deps.storage.saveContestRegistration({ contestId, handle, mode, registeredAt: Date.now(), verified: true, rated: mode === 'regular' ? rated : undefined });
    deps.recommendationsProvider.refresh();
    return result;
  };

  context.subscriptions.push(
    command('openProblem', openProblem),
    command('setHandle', ensureHandle),
    command('searchProblems', async () => {
      const range = await vscode.window.showInputBox({ title: '按 Rating 范围搜索', value: '1200-1500', validateInput: value => /^\d+\s*-\s*\d+$/.test(value.trim()) ? undefined : '请输入如 1200-1500 的范围' });
      if (!range) return;
      const [, lowText, highText] = range.match(/^(\d+)\s*-\s*(\d+)$/)!;
      const low = Number(lowText), high = Number(highText);
      if (low > high) throw new Error('Rating 下限不能高于上限。');
      const problemset = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: '加载 Codeforces 题库…', cancellable: false }, () => deps.api.getProblemset());
      const items = problemset.problems.filter(problem => problem.contestId && !problem.problemsetName && problem.rating && problem.rating >= low && problem.rating <= high)
        .sort((a, b) => (b.contestId ?? 0) - (a.contestId ?? 0) || a.index.localeCompare(b.index))
        .map(problem => ({ label: `${problem.contestId}${problem.index} · ${problem.name}`, description: `Rating ${problem.rating}`, detail: problem.tags.join(', '), problem }));
      const selected = await vscode.window.showQuickPick(items, { title: `题目搜索（Rating ${low}-${high}，共 ${items.length} 题）`, matchOnDescription: true, matchOnDetail: true });
      if (selected) await openProblem(selected.problem);
    }),
    command('refreshContests', async () => {
      await deps.contestsProvider.refresh(true);
      await deps.registrationSync.sync(config.handle);
    }),
    command('configureRecommendationRating', async () => {
      const range = await vscode.window.showInputBox({ title: '设置推荐 Rating 范围', value: `${formatRatingOffset(config.recommendationLowerOffset)} ~ ${formatRatingOffset(config.recommendationUpperOffset)}`, ignoreFocusOut: true,
        validateInput: value => { try { parseRatingOffsets(value); return undefined; } catch (error) { return error instanceof Error ? error.message : String(error); } } });
      if (range === undefined) return;
      const offsets = parseRatingOffsets(range), configuration = vscode.workspace.getConfiguration('codeforcesTrainer');
      await configuration.update('recommendation.ratingLowerOffset', offsets.lowerOffset, vscode.ConfigurationTarget.Global);
      await configuration.update('recommendation.ratingUpperOffset', offsets.upperOffset, vscode.ConfigurationTarget.Global);
      deps.recommendationsProvider.refresh();
      if (await vscode.window.showInformationMessage('推荐 Rating 范围已保存。', '立即刷新推荐')) await vscode.commands.executeCommand('codeforcesTrainer.refreshRecommendations');
    }),
    command('refreshRecommendations', async (options?: { goal?: string; useAI?: boolean }) => {
      const handle = await ensureHandle();
      const useAI = typeof options?.useAI === 'boolean' ? options.useAI : config.recommendationAiEnabled;
      const goal = (options?.goal === undefined ? config.recommendationGoal : options.goal).trim();
      if (goal.length > AI_RECOMMENDATION_GOAL_LIMIT) throw new Error(`训练目标不能超过 ${AI_RECOMMENDATION_GOAL_LIMIT} 个字符。`);
      if (options) {
        const configuration = vscode.workspace.getConfiguration('codeforcesTrainer');
        await configuration.update('recommendation.llmEnabled', useAI, vscode.ConfigurationTarget.Global);
        await configuration.update('recommendation.goal', goal, vscode.ConfigurationTarget.Global);
      }
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: '分析能力并生成训练计划…', cancellable: false }, async progress => {
        const [user, submissions, apiKey] = await Promise.all([deps.api.getUser(handle), deps.api.getSubmissions(handle, config.submissionLimit), useAI ? context.secrets.get(DEEPSEEK_API_KEY_SECRET) : Promise.resolve(undefined)]);
        const rating = user.rating ?? config.defaultRating;
        const { index, profile } = await refreshAbility(handle, submissions);
        progress.report({ message: '分层召回并进行多样性选择' });
        const problemset = await deps.api.getProblemset(), normalizedKey = apiKey?.trim();
        const currentPlan = deps.storage.getTrainingPlan(), currentSnapshot = deps.storage.getRecommendations();
        const currentItems = currentPlan?.handle === handle ? currentPlan.items : currentSnapshot?.handle === handle ? currentSnapshot.items : [];
        const currentRecommendedAt = currentPlan?.handle === handle ? currentPlan.updatedAt : currentSnapshot?.generatedAt;
        const recommendationHistory = recommendationHistoryForHandle(recordRecommendationHistory(
          deps.storage.getRecommendationHistory(), handle, currentItems, currentRecommendedAt
        ), handle);
        const recommendationOptions = {
          ratingLowerOffset: config.recommendationLowerOffset, ratingUpperOffset: config.recommendationUpperOffset,
          orderedTagPriority: config.orderedTagPriority, solvedIds: solvedProblemIds(index), attemptedIds: attemptedProblemIds(index),
          recommendationHistory, reviews: deps.storage.getReviews(), wrongProblems: buildWrongProblemList(handle, index, deps.storage.getWrongProblemBook()), recallCount: 100
        };
        let candidatePool = generateRecommendations(handle, rating, problemset.problems, submissions, profile, {
          ...recommendationOptions, count: useAI && normalizedKey ? AI_RECOMMENDATION_CANDIDATE_COUNT : AI_RECOMMENDATION_COUNT
        });
        const freshCandidates = candidatePool.items.filter(item => recommendationHistory[problemId(item.problem as Problem & { contestId: number })] === undefined);
        if (freshCandidates.length >= AI_RECOMMENDATION_COUNT) candidatePool = { ...candidatePool, items: freshCandidates };
        let recommendations: RecommendationSet = { ...candidatePool, mode: 'algorithm', goal: goal || undefined, fallbackReason: useAI && !normalizedKey ? '未配置 DeepSeek API Key' : undefined };
        if (useAI && normalizedKey) {
          if (candidatePool.items.length <= AI_RECOMMENDATION_COUNT) recommendations.fallbackReason = '合法候选不超过 5 题，无需 AI 重排';
          else {
            progress.report({ message: 'DeepSeek 正在重排白名单候选' });
            try {
              const items = await enhanceRecommendationsWithDeepSeek({ apiKey: normalizedKey, model: config.deepSeekModel, userAgent: config.browserUserAgent, rating, goal, profile, candidates: candidatePool.items, reviews: deps.storage.getReviews() });
              recommendations = { ...candidatePool, generatedAt: Date.now(), items, mode: 'ai', goal: goal || undefined, aiModel: config.deepSeekModel };
            } catch (error) { recommendations.fallbackReason = error instanceof Error ? error.message : String(error); }
          }
        }
        if (recommendations.mode !== 'ai') recommendations = { ...recommendations, generatedAt: Date.now(), items: candidatePool.items.slice(0, AI_RECOMMENDATION_COUNT) };
        await deps.storage.saveRecommendations(recommendations);
        await deps.storage.saveRecommendationHistory(recordRecommendationHistory(
          deps.storage.getRecommendationHistory(), handle, recommendations.items, recommendations.generatedAt
        ));
        await deps.storage.saveTrainingPlan(createTrainingPlan(recommendations));
        deps.recommendationsProvider.refresh();
        vscode.window.showInformationMessage(`已生成 ${recommendations.items.length} 题七日训练计划 · ${recommendations.mode === 'ai' ? `DeepSeek AI（${recommendations.aiModel}）` : '基础算法'}。`);
        if (useAI && recommendations.fallbackReason) vscode.window.showWarningMessage(`本次已回退到基础算法：${recommendations.fallbackReason}`);
      });
    }),
    command('markIncomplete', async (id?: string) => {
      const plan = deps.storage.getTrainingPlan();
      const item = plan?.items.find(entry => problemId(entry.problem as Problem & { contestId: number }) === id);
      if (!plan || !id || !item || item.problem.contestId === undefined) return;
      await deps.storage.saveWrongProblemBook(markWrongProblem(
        deps.storage.getWrongProblemBook(), plan.handle, item.problem as Problem & { contestId: number }
      ));
      deps.recommendationsProvider.refresh();
      vscode.window.showInformationMessage('已加入错题单；重复标记不会重置 10 天推荐冷却。');
    }),
    command('replaceRecommendation', async (id?: string) => {
      const plan = deps.storage.getTrainingPlan(), snapshot = deps.storage.getRecommendations();
      if (!plan || !snapshot || !id) return;
      const excludedIds = new Set(plan.items.map(item => problemId(item.problem as Problem & { contestId: number })));
      const problemset = await deps.api.getProblemset();
      const replacement = generateRecommendations(plan.handle, snapshot.rating, problemset.problems, [], deps.storage.getProfile(), {
        count: 1, recallCount: 100, ratingLowerOffset: config.recommendationLowerOffset, ratingUpperOffset: config.recommendationUpperOffset,
        orderedTagPriority: config.orderedTagPriority,
        solvedIds: solvedProblemIds(deps.storage.getSubmissionIndex()), attemptedIds: attemptedProblemIds(deps.storage.getSubmissionIndex()), excludedIds,
        recommendationHistory: recommendationHistoryForHandle(deps.storage.getRecommendationHistory(), plan.handle),
        reviews: deps.storage.getReviews(), wrongProblems: buildWrongProblemList(plan.handle, deps.storage.getSubmissionIndex(), deps.storage.getWrongProblemBook())
      }).items[0];
      if (!replacement) throw new Error('当前范围没有可用于替换的其他题目。');
      const now = Date.now();
      await deps.storage.saveTrainingPlan(replaceTrainingItem(plan, id, replacement, now));
      await deps.storage.saveRecommendationHistory(recordRecommendationHistory(
        deps.storage.getRecommendationHistory(), plan.handle, [replacement], now
      ));
      deps.recommendationsProvider.refresh();
    }),
    command('clearRecommendations', async () => {
      if (await vscode.window.showWarningMessage('清空当前训练计划？', { modal: true }, '清空') === '清空') {
        await deps.storage.clearRecommendations(); await deps.storage.saveTrainingPlan(undefined); deps.recommendationsProvider.refresh();
      }
    }),
    command('refreshAbilities', async () => {
      const handle = await ensureHandle();
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: '重放全结果能力 Rating…', cancellable: false }, async () => refreshAbility(handle, await deps.api.getSubmissions(handle, config.submissionLimit)));
    }),
    command('runRatingBacktest', async () => {
      const history = deps.storage.getRatingHistory();
      if (!history) throw new Error('请先刷新能力画像，再进行回测。');
      const result = backtestRatingModel(config.handle || history.handle, history, { orderedTagPriority: config.orderedTagPriority, halfLifeDays: config.ratingHalfLifeDays });
      const document = await vscode.workspace.openTextDocument({ language: 'json', content: JSON.stringify(result, null, 2) });
      await vscode.window.showTextDocument(document, { preview: false });
      vscode.window.showInformationMessage(`回测完成：验证 ${result.validationProblems} 题，Brier ${result.brierScore.toFixed(4)}，准确率 ${(result.accuracy * 100).toFixed(1)}%。`);
    }),
    command('startVirtualContest', async () => {
      const handle = await ensureHandle();
      const problems = virtualContestProblems(deps.storage.getTrainingPlan(), deps.storage.getRecommendations());
      if (!problems.length) throw new Error('请先生成训练计划，再创建虚拟比赛。');
      const input = await vscode.window.showInputBox({ title: '虚拟比赛时长（分钟）', value: '120', validateInput: value => Number(value) >= 30 && Number(value) <= 360 ? undefined : '请输入 30～360 分钟' });
      if (!input) return;
      if (!await confirmReplaceActiveContest()) return;
      await deps.storage.saveVirtualContest(createVirtualContest(handle, problems, Number(input)));
      deps.recommendationsProvider.refresh();
    }),
    command('registerContest', async (contestId?: number) => {
      if (!Number.isInteger(contestId)) return;
      const handle = await ensureHandle(), contest = await deps.contestsProvider.find(contestId!);
      if (contest.phase !== 'BEFORE') throw new Error('只有未开赛的比赛需要提前报名；进行中比赛请直接载入，已结束比赛请选择虚拟赛。');
      if (deps.storage.getContestRegistrations().some(item => item.handle === handle && item.contestId === contestId && item.mode === 'regular')) {
        vscode.window.showInformationMessage('插件已记录该比赛的正式报名；开赛后点击“进入真实比赛”。');
        return;
      }
      const confirmed = await vscode.window.showWarningMessage(
        `即将正式报名 ${contest.name}。\n计分报名：按 Codeforces 规则影响 Rating。\n打星报名：不影响 Rating，仅官网开放 non-rated 选项时可用。`,
        { modal: true }, '计分报名', '打星报名（不影响 Rating）'
      );
      if (!confirmed) return;
      const rated = confirmed === '计分报名';
      if (await registerOnWebsite(contest.id, 'regular', handle, rated)) {
        vscode.window.showInformationMessage(`Codeforces 已确认${rated ? '计分' : '打星'}报名。开赛后回到插件点击“进入真实比赛”。`);
      }
    }),
    command('startOfficialVirtualContest', async (contestId?: number) => {
      if (!Number.isInteger(contestId)) return;
      const handle = await ensureHandle(), contest = await deps.contestsProvider.find(contestId!);
      if (contest.phase !== 'FINISHED') throw new Error('只有已结束的比赛可以开始官网虚拟赛。');
      if (deps.storage.getContestRegistrations().some(item => item.handle === handle && item.contestId === contestId && item.mode === 'virtual' && item.verified)) {
        throw new Error('插件已记录该账号参加过这场比赛的官网虚拟赛；Codeforces 不允许重复虚拟参赛。');
      }
      if (!await confirmReplaceActiveContest()) return;
      const problems = await loadContestProblems(contest.id);
      const confirmed = await vscode.window.showWarningMessage(`即将在 Codeforces 官网立即开始虚拟赛：${contest.name}\n时长 ${Math.round(contest.durationSeconds / 60)} 分钟，会计入官网虚拟参赛记录，但不影响 Rating。`, { modal: true }, '立即开始官网虚拟赛');
      if (confirmed !== '立即开始官网虚拟赛') return;
      const registration = await registerOnWebsite(contest.id, 'virtual', handle);
      if (!registration) return;
      const startedAt = registration.resumed && registration.remainingSeconds !== undefined
        ? Date.now() - Math.max(0, contest.durationSeconds - registration.remainingSeconds) * 1000
        : registration.startedAt;
      await deps.storage.saveVirtualContest(createOfficialVirtualContest(handle, contest, problems, startedAt));
      deps.recommendationsProvider.refresh();
      vscode.window.showInformationMessage(`官网虚拟赛注册已确认，整套题目已解锁。${registration.startedAt ? `官网开始时间：${new Date(registration.startedAt).toLocaleString('zh-CN')}。` : ''}提交仍须逐题确认。`);
    }),
    command('enterLiveContest', async (contestId?: number) => {
      if (!Number.isInteger(contestId)) return;
      const handle = await ensureHandle(), contest = await deps.contestsProvider.find(contestId!);
      if (contest.phase !== 'CODING') throw new Error('该比赛当前不在比赛阶段。请先刷新比赛列表。');
      if (!await confirmReplaceActiveContest()) return;
      const problems = await loadContestProblems(contest.id);
      await deps.storage.saveVirtualContest(createLiveContest(handle, contest, problems));
      deps.recommendationsProvider.refresh();
      vscode.window.showInformationMessage('真实比赛题目已载入。请确认已在官网报名；插件中的每次提交都会计入真实比赛。');
    }),
    command('refreshContestSubmissions', async () => {
      await deps.submission.refreshFromWebsite();
      vscode.window.showInformationMessage('已同步 Codeforces 提交结果；网页提交也会按参赛类型计入比赛。');
    }),
    command('refreshVirtualPerformance', async () => {
      const contest = deps.storage.getVirtualContest();
      if (!contest || contest.mode !== 'virtual' || contest.contestId === undefined) throw new Error('请先开始一场官网虚拟赛。');
      let syncedContest = contest;
      const performance = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: '正在估算虚拟赛得分、排名与 Rating…', cancellable: false }, async () => {
        let ratingChangesError = '';
        const [submissions, standings, ratingChanges, user] = await Promise.all([
          deps.api.getSubmissions(contest.handle, config.submissionLimit),
          deps.api.getContestStandings(contest.contestId!),
          deps.api.getContestRatingChanges(contest.contestId!).catch(error => { ratingChangesError = error instanceof Error ? error.message : String(error); return []; }),
          deps.api.getUser(contest.handle)
        ]);
        syncedContest = syncVirtualContestAccepted(contest, submissions);
        const result = estimateVirtualPerformance(syncedContest, submissions, standings, ratingChanges, user.rating ?? config.defaultRating);
        if (ratingChangesError) result.ratingNote = `Rating 数据加载失败：${ratingChangesError}`;
        return result;
      });
      await deps.storage.saveVirtualContest({ ...syncedContest, performance });
      deps.recommendationsProvider.refresh();
      vscode.window.showInformationMessage(`估算排名 ${performance.rank}/${performance.totalParticipants} · 得分 ${performance.score}${performance.ratingDelta === undefined ? '' : ` · Rating ${performance.ratingDelta >= 0 ? '+' : ''}${performance.ratingDelta}`}`);
    }),
    command('virtualAction', async (input?: { action?: 'complete' | 'next' | 'finish'; id?: string }) => {
      const contest = deps.storage.getVirtualContest();
      if (!contest || !input?.action) return;
      await deps.storage.saveVirtualContest(advanceVirtualContest(contest, input.action, input.id));
      deps.recommendationsProvider.refresh();
    }),
    command('openReview', async (key?: ProblemKey) => {
      if (!key || !ProblemPanel.openReview(key)) await openProblem(key);
      if (key) ProblemPanel.openReview(key);
    }),
    command('submit', async (key?: ProblemKey) => {
      let target = key ?? ProblemPanel.currentProblem;
      if (!target) {
        const text = await vscode.window.showInputBox({ title: '提交当前文件', prompt: '输入题号，例如 1900/A', validateInput: value => /^\d+\/?[A-Za-z]\d*$/i.test(value.trim()) ? undefined : '格式示例：1900/A' });
        if (!text) return;
        const match = text.trim().match(/^(\d+)\/?([A-Za-z]\d*)$/i)!;
        target = { contestId: Number(match[1]), index: match[2]!.toUpperCase() };
      }
      await deps.submission.submit(target);
    }),
    command('setDeepSeekKey', async () => {
      const apiKey = await vscode.window.showInputBox({ title: '设置 DeepSeek API Key', password: true, ignoreFocusOut: true, validateInput: value => /^[A-Za-z0-9:_-]{10,}$/.test(value.trim()) ? undefined : '请输入有效的 DeepSeek API Key' });
      if (!apiKey) return;
      await context.secrets.store(DEEPSEEK_API_KEY_SECRET, apiKey.trim()); vscode.window.showInformationMessage('DeepSeek API Key 已安全保存。');
    }),
    command('clearDeepSeekKey', async () => {
      if (await vscode.window.showWarningMessage('清除 DeepSeek API Key？', { modal: true }, '清除') !== '清除') return;
      await context.secrets.delete(DEEPSEEK_API_KEY_SECRET); vscode.window.showInformationMessage('DeepSeek API Key 已清除。');
    }),
    command('setDeepLKey', async () => {
      const apiKey = await vscode.window.showInputBox({ title: '设置 DeepL API Key', password: true, ignoreFocusOut: true, validateInput: value => /^[A-Za-z0-9:_-]{10,}$/.test(value.trim()) ? undefined : '请输入有效的 DeepL API Key' });
      if (!apiKey) return;
      await context.secrets.store(DEEPL_API_KEY_SECRET, apiKey.trim()); vscode.window.showInformationMessage('DeepL API Key 已安全保存。');
    }),
    command('clearDeepLKey', async () => {
      if (await vscode.window.showWarningMessage('清除 DeepL API Key？', { modal: true }, '清除') !== '清除') return;
      await context.secrets.delete(DEEPL_API_KEY_SECRET); vscode.window.showInformationMessage('DeepL API Key 已清除。');
    }),
    command('setSession', async () => {
      const cookie = await vscode.window.showInputBox({ title: '设置 Codeforces 登录会话', password: true, ignoreFocusOut: true, validateInput: value => /(?:^|;\s*)JSESSIONID=[^;]+/.test(normalizeCookieInput(value)) ? undefined : '必须包含 JSESSIONID' });
      if (!cookie) return;
      await context.secrets.store(SESSION_SECRET_KEY, normalizeCookieInput(cookie)); vscode.window.showInformationMessage('登录会话已加密保存。');
    }),
    command('importSessionClipboard', async () => {
      const cookie = normalizeCookieInput(await vscode.env.clipboard.readText());
      if (!/(?:^|;\s*)JSESSIONID=[^;]+/.test(cookie)) throw new Error('剪贴板中没有完整的 JSESSIONID。');
      await context.secrets.store(SESSION_SECRET_KEY, cookie); vscode.window.showInformationMessage('已导入完整登录会话。');
    }),
    command('copyBrowserToken', () => deps.browser.copyToken()),
    command('browserStatus', async () => {
      await deps.browser.start();
      vscode.window.showInformationMessage(deps.browser.connected ? 'Edge 辅助扩展已连接。' : 'Edge 辅助扩展未连接，请检查固定目录和配对令牌。');
    }),
    command('clearSession', async () => { await context.secrets.delete(SESSION_SECRET_KEY); vscode.window.showInformationMessage('Codeforces 登录会话已清除。'); }),
    command('openSubmissionPage', async (key?: ProblemKey) => {
      const target = key ?? ProblemPanel.currentProblem;
      const area = target ? contestAreaForProblem(deps.storage.getVirtualContest(), target) : 'problemset';
      await vscode.env.openExternal(vscode.Uri.parse(target && area === 'contest' ? `https://codeforces.com/contest/${target.contestId}/submit` : target ? problemUrl(target) : 'https://codeforces.com/problemset/submit'));
    })
  );
}
