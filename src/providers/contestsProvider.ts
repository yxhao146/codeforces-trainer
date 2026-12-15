import * as vscode from 'vscode';
import { CodeforcesApi } from '../api/codeforcesApi';
import { config } from '../config';
import { Contest } from '../types';

export class ContestsProvider implements vscode.TreeDataProvider<Contest | string> {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.emitter.event;
  private contests: Contest[] = [];
  private upcoming: Contest[] = [];
  private error = '';

  constructor(private readonly api: CodeforcesApi) {}

  get items(): readonly Contest[] { return this.upcoming; }
  get allItems(): readonly Contest[] { return this.contests; }
  get errorMessage(): string { return this.error; }

  async refresh(force = true, notifyErrors = force): Promise<void> {
    try {
      this.contests = await this.api.getContests(force);
      this.upcoming = this.contests.filter(contest => contest.phase === 'BEFORE' && contest.startTimeSeconds)
        .sort((a, b) => (a.startTimeSeconds ?? 0) - (b.startTimeSeconds ?? 0)).slice(0, config.upcomingContestCount);
      this.error = '';
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
      if (notifyErrors) vscode.window.showErrorMessage(this.error);
    } finally {
      this.emitter.fire();
    }
  }

  async find(contestId: number): Promise<Contest> {
    const cached = this.contests.find(contest => contest.id === contestId);
    if (cached) return cached;
    await this.refresh(true);
    const contest = this.contests.find(item => item.id === contestId);
    if (!contest) throw new Error(`未找到 Codeforces 比赛 ${contestId}。`);
    return contest;
  }

  getTreeItem(item: Contest | string): vscode.TreeItem {
    if (typeof item === 'string') {
      const treeItem = new vscode.TreeItem(item);
      treeItem.contextValue = 'message';
      return treeItem;
    }
    const start = (item.startTimeSeconds ?? 0) * 1000;
    const treeItem = new vscode.TreeItem(item.name, vscode.TreeItemCollapsibleState.None);
    treeItem.description = new Date(start).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    const hours = Math.max(0, Math.floor((start - Date.now()) / 3_600_000));
    treeItem.tooltip = `${item.name}\n开赛：${new Date(start).toLocaleString('zh-CN')}\n时长：${Math.round(item.durationSeconds / 60)} 分钟\n倒计时：约 ${hours} 小时\nID：${item.id}`;
    treeItem.iconPath = new vscode.ThemeIcon('calendar');
    treeItem.command = { command: 'vscode.open', title: '打开比赛', arguments: [vscode.Uri.parse(`https://codeforces.com/contest/${item.id}`)] };
    return treeItem;
  }

  getChildren(): (Contest | string)[] {
    if (this.error && this.upcoming.length === 0) return [this.error];
    return this.upcoming.length ? this.upcoming : ['正在加载近期比赛…'];
  }
}
