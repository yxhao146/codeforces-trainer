import * as vscode from 'vscode';
import { StorageService } from '../services/storageService';
import { AbilityStat } from '../types';

export class AbilityProvider implements vscode.TreeDataProvider<AbilityStat | string> {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.emitter.event;
  constructor(private readonly storage: StorageService) {}
  refresh(): void { this.emitter.fire(); }

  getTreeItem(item: AbilityStat | string): vscode.TreeItem {
    if (typeof item === 'string') return new vscode.TreeItem(item);
    const treeItem = new vscode.TreeItem(item.tag);
    treeItem.description = `Rating ${Math.round(item.rating)}`;
    treeItem.tooltip = `能力 Rating：${Math.round(item.rating)}\n总评权重：${(item.weight * 100).toFixed(1)}%\n总评组成：${Math.round(item.contribution)}\nAC 题数：${item.accepted}\nAC/WA 涉及题数：${item.attempted}\nWA 次数：${item.wrong}`;
    treeItem.iconPath = new vscode.ThemeIcon(item.lastChange < 0 ? 'warning' : item.lastChange > 0 ? 'pass' : 'graph-line');
    return treeItem;
  }

  getChildren(): (AbilityStat | string)[] {
    const profile = this.storage.getProfile();
    if (!profile) return ['暂无能力画像，点击刷新按钮分析提交记录'];
    if (!profile.stats.length) return ['最近提交中没有可统计的 AC/WA 标签'];
    return profile.stats;
  }
}
