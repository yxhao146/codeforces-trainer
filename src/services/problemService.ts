import * as vscode from 'vscode';
import { CodeforcesApi } from '../api/codeforcesApi';
import { WebsiteClient } from '../api/websiteClient';
import { SESSION_SECRET_KEY } from '../config';
import { Problem, ProblemArea, ProblemDocument, ProblemKey, problemId } from '../types';
import { StorageService } from './storageService';

export class ProblemService {
  constructor(
    private readonly api: CodeforcesApi,
    private readonly website: WebsiteClient,
    private readonly storage: StorageService,
    private readonly secrets: vscode.SecretStorage
  ) {}

  async findProblem(key: ProblemKey, area: ProblemArea = 'problemset'): Promise<Problem> {
    const cached = this.storage.getDocument(problemId(key));
    if (cached) return cached.problem;
    const problems = area === 'contest' ? await this.api.getContestProblems(key.contestId) : (await this.api.getProblemset()).problems;
    const problem = problems.find(item => item.contestId === key.contestId && item.index.toUpperCase() === key.index.toUpperCase());
    if (!problem) throw new Error(`${area === 'contest' ? '比赛' : '题库'}中未找到 ${problemId(key)}。`);
    return problem;
  }

  async loadDocument(key: ProblemKey, area: ProblemArea = 'problemset'): Promise<ProblemDocument> {
    const id = problemId(key);
    const cached = this.storage.getDocument(id);
    if (cached) {
      const document = { ...cached, area };
      const legacyMath = /MathJax_Preview|MJXp-/.test(cached.originalHtml)
        || Boolean(cached.translatedHtml && /MathJax_Preview|MJXp-/.test(cached.translatedHtml));
      if (legacyMath) {
        try {
          const cookie = await this.secrets.get(SESSION_SECRET_KEY);
          const originalHtml = await this.website.getStatement(key, cookie, area);
          const refreshed: ProblemDocument = {
            ...document, originalHtml, translatedHtml: undefined, translatedTarget: undefined, translatedProvider: undefined
          };
          await this.storage.saveDocument(refreshed);
          return refreshed;
        } catch {
          if (cached.area !== area) await this.storage.saveDocument(document);
          return document;
        }
      }
      if (cached.area !== area) await this.storage.saveDocument(document);
      return document;
    }
    const problem = await this.findProblem(key, area);
    const cookie = await this.secrets.get(SESSION_SECRET_KEY);
    const originalHtml = await this.website.getStatement(key, cookie, area);
    const document: ProblemDocument = { key, problem, originalHtml, area };
    await this.storage.saveDocument(document);
    return document;
  }
}
