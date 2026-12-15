import * as vscode from 'vscode';

/** Activity Bar 的轻量入口：可见时立即打开编辑器主页面并收起侧边栏。 */
export class LauncherViewProvider implements vscode.WebviewViewProvider {
  constructor(private readonly openMainPanel: () => void) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    view.webview.options = { enableScripts: false };
    view.webview.html = `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';"><style>body{font:13px var(--vscode-font-family);color:var(--vscode-descriptionForeground);padding:18px}p{margin:0}</style></head><body><p>正在打开 Codeforces Trainer 主页面…</p></body></html>`;
    view.onDidChangeVisibility(() => {
      if (view.visible) this.open();
    });
    if (view.visible) queueMicrotask(() => this.open());
  }

  private open(): void {
    this.openMainPanel();
    void vscode.commands.executeCommand('workbench.action.closeSidebar');
  }
}
