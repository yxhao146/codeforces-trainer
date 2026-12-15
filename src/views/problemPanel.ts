import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import { LocalRunResult, ProblemDocument, ProblemKey, ReviewEntry, SubmitMessage, problemId, problemUrl } from '../types';
import { hasUnsavedSourceContent } from '../services/sourceEditor';
import { formatProblemStatement } from '../services/problemFormatter';
import { emptyReview } from '../services/reviewService';

interface PanelCallbacks {
  translate: (key: ProblemKey) => Promise<ProblemDocument>;
  submit: (key: ProblemKey, sourceDocument: vscode.TextDocument) => Promise<void>;
  createSource: () => Promise<vscode.TextDocument>;
  chooseSource: (current: vscode.TextDocument | undefined) => Promise<vscode.TextDocument | undefined>;
  runSamples: (key: ProblemKey, sourceDocument: vscode.TextDocument) => Promise<LocalRunResult[]>;
  getReview: (key: ProblemKey) => ReviewEntry;
  saveReview: (key: ProblemKey, review: ReviewEntry) => Promise<void>;
}

const escape = (value: string): string => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
const safeJson = (value: unknown): string => JSON.stringify(value).replace(/</g, '\\u003c');

export class ProblemPanel {
  private static readonly panels = new Map<string, ProblemPanel>();
  private static activeKey: ProblemKey | undefined;
  private document: ProblemDocument;
  private showTranslated: boolean;
  private readonly disposables: vscode.Disposable[] = [];
  private restoreSourceOnActivate = false;
  static get currentProblem(): ProblemKey | undefined { return this.activeKey; }

  static openReview(key: ProblemKey): boolean {
    const panel = this.panels.get(problemId(key));
    if (!panel) return false;
    panel.panel.reveal(vscode.ViewColumn.One);
    void panel.panel.webview.postMessage({ type: 'showReview' });
    return true;
  }

  static closeInactiveSources(): void {
    setTimeout(() => {
      for (const panel of [...this.panels.values()]) {
        if (panel.panel.active) continue;
        const sourceUri = panel.sourceDocument.uri.toString();
        const sourceIsActive = vscode.window.tabGroups.all.some(group => {
          const input = group.activeTab?.input;
          return group.isActive && input instanceof vscode.TabInputText && input.uri.toString() === sourceUri;
        });
        if (sourceIsActive) continue;
        if (this.activeKey === panel.document.key) this.activeKey = undefined;
        void panel.closeSourceEditor('inactive').catch(error => vscode.window.showWarningMessage(`右侧代码未能自动关闭：${error instanceof Error ? error.message : String(error)}`));
      }
    }, 50);
  }

  static async show(document: ProblemDocument, callbacks: PanelCallbacks, sourceDocument: vscode.TextDocument, extensionUri: vscode.Uri): Promise<ProblemPanel> {
    const id = problemId(document.key);
    const existing = this.panels.get(id);
    let instance: ProblemPanel;
    if (existing) {
      existing.document = document; existing.sourceDocument = sourceDocument; existing.restoreSourceOnActivate = false;
      existing.panel.reveal(vscode.ViewColumn.One); existing.render(); instance = existing;
    } else instance = new ProblemPanel(document, callbacks, sourceDocument, extensionUri);
    this.activeKey = document.key;
    await instance.openSourceEditor();
    return instance;
  }

  private constructor(document: ProblemDocument, private readonly callbacks: PanelCallbacks, private sourceDocument: vscode.TextDocument, private readonly extensionUri: vscode.Uri) {
    this.document = document; this.showTranslated = Boolean(document.translatedHtml);
    const id = problemId(document.key);
    this.panel = vscode.window.createWebviewPanel('codeforcesTrainer.problem', `${document.key.contestId}${document.key.index} · ${document.problem.name}`, vscode.ViewColumn.One, {
      enableScripts: true, retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'media')]
    });
    ProblemPanel.panels.set(id, this); ProblemPanel.activeKey = document.key;
    this.panel.onDidChangeViewState(event => {
      if (event.webviewPanel.active) {
        ProblemPanel.activeKey = this.document.key;
        if (!this.restoreSourceOnActivate) return;
        this.restoreSourceOnActivate = false;
        void this.openSourceEditor(true).catch(error => vscode.window.showWarningMessage(`切回题面后代码未能恢复：${error instanceof Error ? error.message : String(error)}`));
        return;
      }
      ProblemPanel.closeInactiveSources();
    }, null, this.disposables);
    this.panel.onDidDispose(() => {
      ProblemPanel.panels.delete(id);
      if (ProblemPanel.activeKey === document.key) ProblemPanel.activeKey = undefined;
      this.disposables.forEach(item => item.dispose());
      void this.closeSourceEditor('closed').catch(error => vscode.window.showWarningMessage(`右侧代码未能自动关闭：${error instanceof Error ? error.message : String(error)}`));
    }, null, this.disposables);
    this.panel.webview.onDidReceiveMessage(async (message: SubmitMessage | { type: '__toggle__' }) => {
      try {
        if (message.type === '__toggle__') { this.showTranslated = !this.showTranslated; this.render(); return; }
        if (message.type === 'copySample') {
          try {
            await vscode.env.clipboard.writeText(message.text);
            await this.panel.webview.postMessage({ type: 'sampleCopied', requestId: message.requestId });
          } catch (error) {
            await this.panel.webview.postMessage({ type: 'sampleCopyFailed', requestId: message.requestId }); throw error;
          }
          return;
        }
        if (message.type === 'openSource') {
          const selected = await this.callbacks.chooseSource(this.sourceDocument);
          if (!selected) return;
          this.sourceDocument = selected; await this.openSourceEditor(); return;
        }
        if (message.type === 'submit') {
          await this.panel.webview.postMessage({ type: 'submissionStarted' });
          try { await this.callbacks.submit(message.key, this.sourceDocument); }
          finally { await this.panel.webview.postMessage({ type: 'submissionFinished' }); }
        }
        if (message.type === 'runSamples') {
          await this.panel.webview.postMessage({ type: 'runStarted' });
          const results = await this.callbacks.runSamples(message.key, this.sourceDocument);
          await this.panel.webview.postMessage({ type: 'runResults', results });
        }
        if (message.type === 'saveReview') {
          if (!message.review || message.review.problemId !== problemId(message.key)) throw new Error('复盘题号不匹配。');
          await this.callbacks.saveReview(message.key, message.review);
          await this.panel.webview.postMessage({ type: 'reviewSaved', review: this.callbacks.getReview(message.key) });
        }
        if (message.type === 'translate') {
          await this.panel.webview.postMessage({ type: 'translationStarted' });
          this.document = await this.callbacks.translate(message.key);
          this.showTranslated = true; this.render();
          vscode.window.showInformationMessage('题面翻译已完成并缓存。');
        }
        if (message.type === 'openExternal') await vscode.env.openExternal(vscode.Uri.parse(this.document.area === 'contest'
          ? `https://codeforces.com/contest/${message.key.contestId}/problem/${encodeURIComponent(message.key.index)}` : problemUrl(message.key)));
      } catch (error) {
        await this.panel.webview.postMessage({ type: 'operationStopped' });
        vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
      }
    }, null, this.disposables);
    this.render();
  }

  private readonly panel: vscode.WebviewPanel;
  private async openSourceEditor(preserveFocus = false): Promise<void> {
    if (this.sourceDocument.isClosed) {
      this.sourceDocument = this.sourceDocument.uri.scheme === 'untitled'
        ? await this.callbacks.createSource() : await vscode.workspace.openTextDocument(this.sourceDocument.uri);
    }
    await vscode.window.showTextDocument(this.sourceDocument, { viewColumn: vscode.ViewColumn.Two, preserveFocus, preview: false });
  }
  private async closeSourceEditor(reason: 'closed' | 'inactive'): Promise<void> {
    if (reason === 'inactive') this.restoreSourceOnActivate = true;
    const sourceUri = this.sourceDocument.uri.toString();
    const shared = [...ProblemPanel.panels.values()].some(panel => panel !== this && panel.sourceDocument.uri.toString() === sourceUri);
    if (shared) return;
    const stateText = reason === 'closed' ? '题面已关闭' : '题面已切换到其他界面';
    if (hasUnsavedSourceContent(this.sourceDocument)) {
      vscode.window.showWarningMessage(`${stateText}；右侧代码有未保存修改，已保留。`); return;
    }
    const tabs = vscode.window.tabGroups.all.filter(group => group.viewColumn === vscode.ViewColumn.Two)
      .flatMap(group => group.tabs).filter(tab => tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === sourceUri);
    if (tabs.length > 0 && !await vscode.window.tabGroups.close(tabs, true)) vscode.window.showWarningMessage(`${stateText}，请手动关闭右侧代码。`);
  }
  update(document: ProblemDocument): void { this.document = document; this.showTranslated = Boolean(document.translatedHtml); this.render(); }

  private render(): void {
    const { problem, key } = this.document;
    const nonce = randomBytes(16).toString('base64');
    const hasTranslation = Boolean(this.document.translatedHtml);
    const rawStatement = this.showTranslated && this.document.translatedHtml ? this.document.translatedHtml : this.document.originalHtml;
    const statement = formatProblemStatement(rawStatement);
    const translationName = this.document.translatedProvider === 'deepseek' ? 'DeepSeek' : this.document.translatedProvider === 'deepl' ? 'DeepL' : this.document.translatedProvider === 'microsoft' ? '微软翻译' : this.document.translatedProvider === 'mymemory' ? 'MyMemory' : '公共机器翻译服务';
    const styleUri = this.panel.webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'problem.css'));
    const scriptUri = this.panel.webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'problem.js'));
    const review = this.callbacks.getReview(key) ?? emptyReview(key);
    this.panel.title = `${key.contestId}${key.index} · ${problem.name}`;
    this.panel.webview.html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src ${this.panel.webview.cspSource}; img-src https: http: data:; style-src 'unsafe-inline' ${this.panel.webview.cspSource}; script-src 'nonce-${nonce}';">
<title>${escape(problem.name)}</title><link rel="stylesheet" href="${styleUri}"></head><body>
<header class="problem-header"><h1>${escape(`${key.contestId}${key.index}. ${problem.name}`)}</h1><div class="meta">Rating ${problem.rating ?? '未知'} · <a href="${this.document.area === 'contest' ? `https://codeforces.com/contest/${key.contestId}/problem/${encodeURIComponent(key.index)}` : problemUrl(key)}">Codeforces 原题</a></div><div class="tags">${problem.tags.map(tag => `<span class="tag">${escape(tag)}</span>`).join('')}</div></header>
<div class="toolbar"><button id="submit">提交右侧代码</button><button class="secondary" id="runSamples">运行本地样例</button><button class="secondary" id="openSource">打开右侧代码</button><button class="secondary" id="reviewToggle">错题复盘</button><button class="secondary" id="translate">${hasTranslation ? '重新翻译' : '翻译题面'}</button>${hasTranslation ? `<button class="secondary" id="toggle">${this.showTranslated ? '显示原文' : '显示译文'}</button>` : ''}<button class="secondary" id="open">网页提交</button></div>
<section id="runner-panel" class="tool-panel" hidden><div class="tool-heading"><h2>本地样例评测</h2><span>仅运行当前右侧代码 · 默认单样例限时</span></div><div id="run-results" class="run-results"><p>点击“运行本地样例”开始。请确保本机已安装对应编译器或解释器。</p></div></section>
<section id="review-panel" class="tool-panel" hidden><div class="tool-heading"><h2>错题复盘</h2><span>私密笔记保存在本机，不发送给 AI</span></div><form id="review-form" class="review-form"><label>错误类型<select id="review-mistake"><option value="none">未分类</option><option value="idea">思路不清</option><option value="boundary">边界错误</option><option value="complexity">复杂度不足</option><option value="implementation">实现错误</option><option value="runtime">运行错误</option><option value="compilation">编译问题</option><option value="other">其他</option></select></label><label>复杂度<input id="review-complexity" maxlength="100" placeholder="例如 O(n log n)"></label><label>错误原因<textarea id="review-cause" maxlength="1000"></textarea></label><label>正确思路<textarea id="review-solution" maxlength="2000"></textarea></label><label>私密笔记<textarea id="review-notes" maxlength="4000"></textarea></label><button type="submit">保存复盘</button><span id="review-status" role="status"></span></form></section>
<main class="problem-statement">${statement}</main><p class="notice">译文由${translationName}生成，仅供参考；样例输入输出保持原文。本地运行不是安全沙箱，请勿执行不可信代码。</p>
<script nonce="${nonce}">window.codeforcesProblemKey=${safeJson(key)};window.codeforcesReview=${safeJson(review)};</script><script nonce="${nonce}" src="${scriptUri}"></script>
</body></html>`;
  }
}
