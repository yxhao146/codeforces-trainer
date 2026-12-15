import * as vscode from 'vscode';
import { CodeforcesApi } from './api/codeforcesApi';
import { WebsiteClient } from './api/websiteClient';
import { registerCommands } from './commands';
import { AbilityProvider } from './providers/abilityProvider';
import { ContestsProvider } from './providers/contestsProvider';
import { RecommendationsProvider } from './providers/recommendationsProvider';
import { ProblemService } from './services/problemService';
import { StorageService } from './services/storageService';
import { SubmissionService } from './services/submissionService';
import { TranslationService } from './services/translationService';
import { BrowserBridgeServer } from './browser/bridgeServer';
import { LauncherViewProvider } from './views/launcherView';
import { MainPanel } from './views/mainPanel';
import { PersistentCache } from './services/persistentCache';
import { ContestRegistrationSync } from './services/contestRegistrationSync';

export function activate(context: vscode.ExtensionContext): void {
  const api = new CodeforcesApi(new PersistentCache(context.globalStorageUri.fsPath));
  const browser = new BrowserBridgeServer(context.secrets);
  const website = new WebsiteClient(browser);
  const storage = new StorageService(context.globalState);
  const problems = new ProblemService(api, website, storage, context.secrets);
  const translation = new TranslationService(storage, context.secrets, message => {
    void vscode.window.showWarningMessage(message);
  });
  const contestsProvider = new ContestsProvider(api);
  const recommendationsProvider = new RecommendationsProvider(storage);
  const abilityProvider = new AbilityProvider(storage);
  const submission = new SubmissionService(context, api, website, storage, () => recommendationsProvider.refresh());
  const registrationSync = new ContestRegistrationSync(storage, website, contestsProvider, () => recommendationsProvider.refresh());
  const openMainPanel = () => {
    MainPanel.show(context, { api, storage, contestsProvider, recommendationsProvider, abilityProvider, browser, submission, registrationSync });
  };

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('codeforcesTrainer.launcher', new LauncherViewProvider(openMainPanel)),
    vscode.commands.registerCommand('codeforcesTrainer.openDashboard', openMainPanel),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('codeforcesTrainer.recommendation')) recommendationsProvider.refresh();
    }),
    browser
  );
  registerCommands(context, { api, storage, problems, translation, submission, contestsProvider, recommendationsProvider, abilityProvider, browser, website, registrationSync });
  void browser.start().catch(error => vscode.window.showWarningMessage(`浏览器桥接启动失败：${error instanceof Error ? error.message : String(error)}`));
  void contestsProvider.refresh(false);
}

export function deactivate(): void {}
