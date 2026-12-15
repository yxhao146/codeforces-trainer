import * as vscode from 'vscode';
import { config } from '../config';
import { formatRatingOffset } from '../services/ratingRange';
import { StorageService } from '../services/storageService';
import { Recommendation } from '../types';

interface RatingRangeNode {
  kind: 'ratingRange';
}

interface ActionNode {
  kind: 'searchProblems' | 'refreshRecommendations';
}

type RecommendationNode = Recommendation | string | RatingRangeNode | ActionNode;

const ratingRangeNode: RatingRangeNode = { kind: 'ratingRange' };
const searchProblemsNode: ActionNode = { kind: 'searchProblems' };
const refreshRecommendationsNode: ActionNode = { kind: 'refreshRecommendations' };

export class RecommendationsProvider implements vscode.TreeDataProvider<RecommendationNode> {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.emitter.event;
  constructor(private readonly storage: StorageService) {}
  refresh(): void { this.emitter.fire(); }

  getTreeItem(item: RecommendationNode): vscode.TreeItem {
    if (typeof item === 'string') {
      const message = new vscode.TreeItem(item);
      message.contextValue = 'message';
      return message;
    }
    if ('kind' in item) {
      if (item.kind === 'ratingRange') {
        const lower = config.recommendationLowerOffset;
        const upper = config.recommendationUpperOffset;
        const treeItem = new vscode.TreeItem(`Rating ${formatRatingOffset(lower)} ～ ${formatRatingOffset(upper)}`);
        treeItem.description = '点击修改推荐范围';
        treeItem.tooltip = `推荐题的 Rating 范围：当前 Rating ${formatRatingOffset(lower)} ～ 当前 Rating ${formatRatingOffset(upper)}。\n点击即可修改；保存后可立即刷新推荐。`;
        treeItem.iconPath = new vscode.ThemeIcon('settings-gear');
        treeItem.contextValue = 'ratingRange';
        treeItem.command = { command: 'codeforcesTrainer.configureRecommendationRating', title: '设置推荐 Rating 范围' };
        return treeItem;
      }
      const search = item.kind === 'searchProblems';
      const treeItem = new vscode.TreeItem(search ? '搜索题目' : '刷新推荐');
      treeItem.description = search ? '按 Rating、题号、题名或标签查找' : '按当前范围重新生成 5 题';
      treeItem.tooltip = search ? '打开题目搜索，可按 Rating 范围筛选，再按题号、题名或标签查找。' : '读取当前 Rating 和最近提交，按当前推荐范围重新生成 5 道固定推荐。';
      treeItem.iconPath = new vscode.ThemeIcon(search ? 'search' : 'refresh');
      treeItem.contextValue = 'action';
      treeItem.command = {
        command: search ? 'codeforcesTrainer.searchProblems' : 'codeforcesTrainer.refreshRecommendations',
        title: search ? '搜索题目' : '刷新推荐'
      };
      return treeItem;
    }
    const { problem, reason } = item;
    const treeItem = new vscode.TreeItem(`${problem.contestId}${problem.index} · ${problem.name}`);
    treeItem.description = `Rating ${problem.rating ?? '?'}`;
    treeItem.tooltip = `${reason}\n标签：${problem.tags.join(', ') || '无'}`;
    treeItem.iconPath = new vscode.ThemeIcon('target');
    treeItem.contextValue = 'problem';
    treeItem.command = { command: 'codeforcesTrainer.openProblem', title: '打开题目', arguments: [problem] };
    return treeItem;
  }

  getChildren(): RecommendationNode[] {
    const saved = this.storage.getRecommendations();
    const content: RecommendationNode[] = saved?.items.length
      ? saved.items
      : ['暂无固定推荐，点击上方“刷新推荐”生成 5 题'];
    return [ratingRangeNode, searchProblemsNode, refreshRecommendationsNode, ...content];
  }
}
