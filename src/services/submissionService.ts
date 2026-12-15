import * as vscode from 'vscode';
import { CodeforcesApi } from '../api/codeforcesApi';
import { WebsiteClient } from '../api/websiteClient';
import { config, SESSION_SECRET_KEY } from '../config';
import { ProblemArea, ProblemKey, Submission, SubmissionTask, problemId, problemUrl } from '../types';
import { selectSubmissionDocument } from './sourceEditor';
import { StorageService } from './storageService';
import { SubmissionTaskManager, hashSource, reconcileUnknownSubmission } from './submissionTask';
import { mergeSubmissionIndex } from './submissionIndex';
import { contestAreaForProblem, syncVirtualContestAccepted } from './virtualContest';

const verdictNames: Record<string, string> = {
  OK: 'Accepted', WRONG_ANSWER: 'Wrong Answer', TIME_LIMIT_EXCEEDED: 'Time Limit Exceeded', MEMORY_LIMIT_EXCEEDED: 'Memory Limit Exceeded', RUNTIME_ERROR: 'Runtime Error', COMPILATION_ERROR: 'Compilation Error', PRESENTATION_ERROR: 'Presentation Error', CHALLENGED: 'Hacked', SKIPPED: 'Skipped', REJECTED: 'Rejected'
};

export interface SubmissionContext {
  area?: ProblemArea;
  live?: boolean;
}

export class SubmissionService implements vscode.Disposable {
  private readonly tasks: SubmissionTaskManager;
  private readonly recoveryTimer: NodeJS.Timeout;
  private recovering = false;
  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly api: CodeforcesApi,
    private readonly website: WebsiteClient,
    private readonly storage: StorageService,
    private readonly onUpdate: () => void = () => undefined
  ) {
    this.tasks = new SubmissionTaskManager(() => storage.getSubmissionTask(), task => storage.saveSubmissionTask(task));
    this.recoveryTimer = setInterval(() => { void this.recoverInBackground(); }, 15_000);
    context.subscriptions.push(this);
  }

  dispose(): void { clearInterval(this.recoveryTimer); }

  async submit(key: ProblemKey, boundSource?: vscode.TextDocument, context: SubmissionContext = {}): Promise<void> {
    const activeContest = this.storage.getVirtualContest();
    const area = context.area ?? contestAreaForProblem(activeContest, key);
    await this.tasks.run(key, async () => {
      const rightSource = boundSource ? vscode.window.visibleTextEditors.find(editor => editor.viewColumn === vscode.ViewColumn.Two)?.document : undefined;
      const document = boundSource ? selectSubmissionDocument(rightSource, boundSource) : vscode.window.activeTextEditor?.document;
      if (!document) throw new Error(boundSource ? '请先在右侧打开包含源码的文件。' : '请先打开并选中源码的文件。');
      const source = document.getText();
      if (!source.trim()) throw new Error(boundSource ? '右侧代码为空，无法提交。' : '当前文件为空，无法提交。');
      if (!config.handle) throw new Error('请先在设置中填写 Codeforces Handle。');
      const unresolved = this.storage.getSubmissionTask();
      if (unresolved && unresolved.handle === config.handle && problemId(unresolved.key) === problemId(key) && !['finished'].includes(unresolved.status)) {
        if (unresolved.submissionId) {
          await this.pollResult(unresolved);
          return;
        }
        const recovered = await this.reconcile(unresolved);
        if (recovered) { await this.pollResult(recovered); return; }
        const choice = await vscode.window.showWarningMessage(`${problemId(key)} 存在结果未确认的历史提交。为避免重复提交，请先在网页确认；只有确认网站未收到后才能放弃本地任务。`, '打开提交记录', '放弃本地任务');
        if (choice === '打开提交记录') await vscode.env.openExternal(vscode.Uri.parse(area === 'contest' ? `https://codeforces.com/contest/${key.contestId}/my` : 'https://codeforces.com/problemset/status?my=on'));
        if (choice === '放弃本地任务') await this.tasks.clear();
        return;
      }
      const cookie = await this.context.secrets.get(SESSION_SECRET_KEY);
      if (!cookie && !this.website.browserConnected) {
        const choice = await vscode.window.showWarningMessage('提交需要连接 Edge 辅助扩展，或设置已登录的 JSESSIONID Cookie。', '复制桥接令牌', '设置会话', '打开网页提交');
        if (choice === '复制桥接令牌') await vscode.commands.executeCommand('codeforcesTrainer.copyBrowserToken');
        if (choice === '设置会话') await vscode.commands.executeCommand('codeforcesTrainer.setSession');
        if (choice === '打开网页提交') await vscode.env.openExternal(vscode.Uri.parse(area === 'contest' ? `https://codeforces.com/contest/${key.contestId}/submit` : problemUrl(key)));
        return;
      }
      const sourceLabel = boundSource ? '右侧代码' : '当前文件';
      const liveWarning = area === 'contest' && (context.live || activeContest?.mode === 'live') ? '\n这是真实比赛提交，将计入正式参赛记录并可能影响 Rating。' : '';
      const confirmed = await vscode.window.showInformationMessage(`提交 ${problemId(key)} ${sourceLabel}？语言 ID：${config.language}${liveWarning}`, { modal: true }, '确认提交');
      if (confirmed !== '确认提交') return;

      const before = await this.api.getSubmissions(config.handle, 10).catch(() => []);
      await this.rememberSubmissions(before);
      const task: SubmissionTask = {
        version: 1, handle: config.handle, key, sourceHash: hashSource(source), language: config.language,
        startedAt: Math.floor(Date.now() / 1000), status: 'submitting', knownIdsBefore: before.map(item => item.id), updatedAt: Date.now()
      };
      await this.tasks.save(task);
      try {
        const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `正在提交 ${problemId(key)}…`, cancellable: false }, () => this.website.submit(key, source, config.language, cookie ?? '', area));
        const submitted: SubmissionTask = { ...task, submissionId: result.submissionId, status: result.submissionId ? 'submitted' : 'unknown', updatedAt: Date.now() };
        await this.tasks.save(submitted);
        const resolved = (submitted.submissionId ? submitted : await this.reconcile(submitted)) ?? submitted;
        if (!resolved.submissionId) {
          vscode.window.showWarningMessage('网站可能已收到代码，但没有返回可靠提交 ID。已保存任务并停止自动重试，请先在网页提交记录中确认。');
          return;
        }
        await this.pollResult(resolved);
      } catch (error) {
        await this.tasks.save({ ...task, status: 'unknown', updatedAt: Date.now() });
        throw new Error(`提交结果未确认，已阻止自动重试：${error instanceof Error ? error.message : String(error)}`);
      }
    });
  }

  private async rememberSubmissions(submissions: Submission[]): Promise<void> {
    const handle = config.handle || this.storage.getVirtualContest()?.handle || this.storage.getSubmissionTask()?.handle;
    if (handle) {
      const index = mergeSubmissionIndex(handle, submissions, this.storage.getSubmissionIndex());
      await this.storage.saveSubmissionIndex(index);
    }
    const contest = this.storage.getVirtualContest();
    if (!contest) return;
    const synced = syncVirtualContestAccepted(contest, submissions);
    if (synced !== contest) {
      await this.storage.saveVirtualContest(synced);
      this.onUpdate();
    }
  }

  async refreshFromWebsite(): Promise<void> {
    const contest = this.storage.getVirtualContest();
    const handle = config.handle || contest?.handle || this.storage.getSubmissionTask()?.handle;
    if (!handle) throw new Error('请先设置 Codeforces Handle。');
    const submissions = await this.api.getSubmissions(handle, Math.min(100, Math.max(20, config.submissionLimit)));
    await this.syncSubmissions(submissions);
    this.onUpdate();
  }

  async syncSubmissions(submissions: Submission[]): Promise<void> {
    await this.rememberSubmissions(submissions);
    const task = this.storage.getSubmissionTask();
    if (!task || task.status === 'finished' || this.tasks.isSubmitting(task.key)) return;
    const resolved = task.submissionId ? task : this.reconcileObservations(task, submissions) ?? task;
    if (resolved !== task) await this.tasks.save(resolved);
    if (!resolved.submissionId) return;
    const latest = submissions.find(item => item.id === resolved.submissionId);
    if (latest?.verdict && latest.verdict !== 'TESTING') await this.finishTask(resolved, latest);
  }

  private async recoverInBackground(): Promise<void> {
    if (this.recovering) return;
    const contest = this.storage.getVirtualContest();
    const task = this.storage.getSubmissionTask();
    const activeContest = contest?.status === 'running' && Date.now() < contest.endsAt + 5 * 60_000;
    if (!activeContest && (!task || task.status === 'finished')) return;
    this.recovering = true;
    try { await this.refreshFromWebsite(); }
    catch { /* Background recovery retries on the next interval. */ }
    finally { this.recovering = false; }
  }

  private reconcileObservations(task: SubmissionTask, submissions: Submission[]): SubmissionTask | undefined {
    const known = new Set(task.knownIdsBefore);
    const candidates = submissions.filter(item => !known.has(item.id) && item.creationTimeSeconds >= task.startedAt - 15
      && item.problem.contestId === task.key.contestId && item.problem.index.toUpperCase() === task.key.index.toUpperCase()
      && (!item.programmingLanguage || !task.language || item.programmingLanguage.length > 0));
    const hashes = new Map<number, string>();
    if (candidates.length === 1) hashes.set(candidates[0]!.id, task.sourceHash);
    const id = reconcileUnknownSubmission(task, known, candidates.map(item => ({ ...item, sourceHash: hashes.get(item.id) })));
    return id ? { ...task, submissionId: id, status: 'submitted', updatedAt: Date.now() } : undefined;
  }

  private async reconcile(task: SubmissionTask): Promise<SubmissionTask | undefined> {
    try {
      const submissions = await this.api.getSubmissions(task.handle, 20);
      await this.rememberSubmissions(submissions);
      return this.reconcileObservations(task, submissions);
    } catch { return undefined; }
  }

  private async pollResult(initialTask: SubmissionTask): Promise<void> {
    let latest: Submission | undefined;
    let task: SubmissionTask = { ...initialTask, status: 'judging', updatedAt: Date.now() };
    await this.tasks.save(task);
    try {
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `${problemId(task.key)} 等待评测…`, cancellable: true }, async (progress, token) => {
        for (let attempt = 0; attempt < 100; attempt++) {
          if (token.isCancellationRequested) return;
          try {
            const submissions = await this.api.getSubmissions(task.handle, 20);
            await this.rememberSubmissions(submissions);
            latest = submissions.find(item => item.id === task.submissionId);
            if (latest) {
              const verdict = latest.verdict ?? 'TESTING';
              progress.report({ message: `${verdictNames[verdict] ?? verdict} · ${latest.passedTestCount ?? 0} tests` });
              if (verdict !== 'TESTING' && latest.verdict) break;
            }
          } catch {
            progress.report({ message: '读取评测结果失败，将自动重试…' });
          }
          await new Promise<void>(resolve => {
            const timer = setTimeout(resolve, 3000);
            token.onCancellationRequested(() => { clearTimeout(timer); resolve(); });
          });
        }
      });
    } catch (error) {
      await this.tasks.save({ ...task, status: 'unknown', updatedAt: Date.now() });
      vscode.window.showWarningMessage(`提交 ID ${task.submissionId} 已保存，但评测状态获取失败：${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    if (!latest) {
      await this.tasks.save({ ...task, status: 'unknown', updatedAt: Date.now() });
      vscode.window.showWarningMessage(`提交 ID ${task.submissionId} 已保存，暂未找到评测项。插件会继续在后台恢复结果，也可在网页查看。`);
      return;
    }
    if ((latest.verdict ?? 'TESTING') === 'TESTING') return;
    await this.finishTask(task, latest);
  }

  private async finishTask(task: SubmissionTask, latest: Submission): Promise<void> {
    const verdict = latest.verdict!;
    await this.tasks.save({ ...task, status: 'finished', updatedAt: Date.now() });
    this.onUpdate();
    if (verdict === 'OK') {
      const reviews = this.storage.getReviews();
      const review = reviews[problemId(task.key)];
      if (review) await this.storage.saveReviews({ ...reviews, [review.problemId]: { ...review, secondAcceptedAt: Date.now(), updatedAt: Date.now() } });
    }
    const message = `${problemId(task.key)}：${verdictNames[verdict] ?? verdict}${latest.passedTestCount !== undefined ? `（通过 ${latest.passedTestCount} 个测试）` : ''}`;
    const choice = await (verdict === 'OK' ? vscode.window.showInformationMessage(message, '查看提交') : vscode.window.showWarningMessage(message, '查看提交', '记录复盘'));
    if (choice === '查看提交') {
      const url = latest.contestId ? `https://codeforces.com/problemset/submission/${latest.contestId}/${latest.id}` : 'https://codeforces.com/problemset/status?my=on';
      await vscode.env.openExternal(vscode.Uri.parse(url));
    }
    if (choice === '记录复盘') await vscode.commands.executeCommand('codeforcesTrainer.openReview', task.key);
  }
}
