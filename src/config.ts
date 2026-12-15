import * as vscode from 'vscode';
const section = () => vscode.workspace.getConfiguration('codeforcesTrainer');
export const config = {
  get handle(): string { return section().get<string>('handle', '').trim(); },
  get defaultRating(): number { return section().get<number>('defaultRating', 1200); },
  get submissionLimit(): number { return section().get<number>('submissionLimit', 1000); },
  get recommendationLowerOffset(): number { return section().get<number>('recommendation.ratingLowerOffset', -100); },
  get recommendationUpperOffset(): number { return section().get<number>('recommendation.ratingUpperOffset', 300); },
  get recommendationAiEnabled(): boolean { return section().get<boolean>('recommendation.llmEnabled', false); },
  get recommendationGoal(): string { return section().get<string>('recommendation.goal', '').trim(); },
  get orderedTagPriority(): boolean { return section().get<boolean>('rating.orderedTagPriority', false); },
  get ratingHalfLifeDays(): number { return Math.max(0, section().get<number>('rating.halfLifeDays', 180)); },
  get language(): string { return section().get<string>('language', '54'); },
  get translationTarget(): string { return section().get<string>('translation.target', 'zh-CN').trim() || 'zh-CN'; },
  get translationEndpoint(): string { return section().get<string>('translation.endpoint', 'https://api.mymemory.translated.net/get').trim(); },
  get translationEmail(): string { return section().get<string>('translation.email', '').trim(); },
  get deepSeekModel(): 'deepseek-v4-pro' | 'deepseek-flash' {
    const model = section().get<string>('translation.deepSeekModel', 'deepseek-flash');
    return model === 'deepseek-v4-pro' ? model : 'deepseek-flash';
  },
  get upcomingContestCount(): number { return section().get<number>('upcomingContestCount', 12); },
  get runnerTimeoutMs(): number { return section().get<number>('runner.timeoutMs', 5000); },
  get runnerCommands(): { cpp: string; python: string; pypy: string; javac: string; java: string } {
    return {
      cpp: section().get<string>('runner.cppCommand', 'g++').trim() || 'g++',
      python: section().get<string>('runner.pythonCommand', 'python').trim() || 'python',
      pypy: section().get<string>('runner.pypyCommand', 'pypy3').trim() || 'pypy3',
      javac: section().get<string>('runner.javacCommand', 'javac').trim() || 'javac',
      java: section().get<string>('runner.javaCommand', 'java').trim() || 'java'
    };
  },
  get browserUserAgent(): string { return section().get<string>('browserUserAgent', '').trim() || DEFAULT_BROWSER_USER_AGENT; },
  get networkProxy(): string {
    return section().get<string>('network.proxy', '').trim()
      || vscode.workspace.getConfiguration('http').get<string>('proxy', '').trim();
  }
};
export const DEFAULT_BROWSER_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36 Edg/158.0.0.0';
export const SESSION_SECRET_KEY = 'codeforcesTrainer.session.v1';
export const DEEPSEEK_API_KEY_SECRET = 'codeforcesTrainer.deepseek.apiKey.v1';
export const DEEPL_API_KEY_SECRET = 'codeforcesTrainer.deepl.apiKey.v1';
export const USER_AGENT = DEFAULT_BROWSER_USER_AGENT;
