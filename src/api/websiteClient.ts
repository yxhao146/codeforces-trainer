import * as cheerio from 'cheerio';
import sanitizeHtml from 'sanitize-html';
import { ProblemArea, ProblemKey } from '../types';
import { config } from '../config';
import type { BrowserBridgeServer } from '../browser/bridgeServer';
import { normalizeMathJax } from '../services/statementMath';
import { fetchWithRetry } from '../services/networkRequest';
import { codeforcesFetch } from '../services/codeforcesFetch';

export interface SubmitResult {
  submissionId?: number;
}
export interface RegisterResult {
  registered: boolean;
  alreadyRegistered?: boolean;
  startedAt?: number;
  resumed?: boolean;
  remainingSeconds?: number;
}
export interface ContestRegistrationStatus {
  contestId: number;
  registered: boolean;
  rated?: boolean;
}

class WebsiteHttpError extends Error {
  constructor(readonly status: number, url: string) {
    super(`HTTP ${status}（${new URL(url).hostname}）`);
  }
}

const BROWSER_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const STATEMENT_HOSTS = ['https://codeforces.com', 'https://m1.codeforces.com', 'https://m2.codeforces.com', 'https://m3.codeforces.com'];

export class WebsiteClient {
  constructor(private readonly browser?: BrowserBridgeServer) {}

  get browserConnected(): boolean {
    return this.browser?.connected ?? false;
  }

  private async fetchText(url: string, init: RequestInit = {}): Promise<{ html: string; response: Response }> {
    let response: Response;
    try {
      response = await fetchWithRetry(url, {
        ...init,
        headers: {
          'User-Agent': config.browserUserAgent || BROWSER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          ...(init.headers ?? {})
        }
      }, { fetchImpl: codeforcesFetch, timeoutMs: 25_000 });
    } catch (error) {
      throw new Error(`网络连接失败（${new URL(url).hostname}）：${error instanceof Error ? error.message : String(error)}`);
    }
    if (!response.ok) throw new WebsiteHttpError(response.status, url);
    return { html: await response.text(), response };
  }

  async getStatement(key: ProblemKey, cookie?: string, area: ProblemArea = 'problemset'): Promise<string> {
    if (this.browserConnected) {
      const html = await this.browser!.getStatement(key, area);
      const statement = this.extractStatement(html, area === 'contest'
        ? `https://codeforces.com/contest/${key.contestId}/problem/${key.index}`
        : `https://codeforces.com/problemset/problem/${key.contestId}/${key.index}`);
      if (!statement) throw new Error('浏览器辅助扩展返回了无效题面。');
      return statement;
    }
    let lastError: unknown;
    for (const host of STATEMENT_HOSTS) {
      const path = area === 'contest'
        ? `/contest/${key.contestId}/problem/${encodeURIComponent(key.index)}`
        : `/problemset/problem/${key.contestId}/${encodeURIComponent(key.index)}`;
      const url = `${host}${path}?locale=en`;
      try {
        const headers: Record<string, string> = cookie && host === 'https://codeforces.com' ? { Cookie: cookie } : {};
        const { html } = await this.fetchText(url, { headers });
        const statement = this.extractStatement(html, url);
        if (statement) return statement;
        lastError = new Error(`${new URL(host).hostname} 未返回有效题面`);
      } catch (error) {
        lastError = error;
      }
    }
    const detail = lastError instanceof Error ? lastError.message : String(lastError);
    throw new Error(`Codeforces 官网及镜像均未返回题面（${detail}）。可设置完整浏览器 Cookie 和对应 User-Agent 后重试；若仍是 403，请直接在浏览器查看原题。`);
  }

  private extractStatement(html: string, url: string): string | undefined {
    const $ = cheerio.load(html);
    const statement = $('.problem-statement').first();
    if (!statement.length) return undefined;
    normalizeMathJax(statement, $);
    statement.find('script, style, iframe, object, embed, form, input, button').remove();
    statement.find('[src], [href]').each((_, element) => {
      const attributes = element.attribs;
      for (const name of ['src', 'href']) {
        const value = attributes[name];
        if (value) attributes[name] = new URL(value, url).toString();
      }
    });
    return sanitizeHtml(statement.html() ?? '', {
      allowedTags: ['div', 'p', 'span', 'br', 'b', 'strong', 'i', 'em', 'u', 'sub', 'sup', 'center', 'ul', 'ol', 'li', 'pre', 'code', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'img', 'a', 'h1', 'h2', 'h3', 'blockquote'],
      allowedAttributes: {
        '*': ['class', 'style'],
        'img': ['src', 'alt', 'width', 'height'],
        'a': ['href', 'title'],
        'td': ['colspan', 'rowspan'],
        'th': ['colspan', 'rowspan']
      },
      allowedSchemes: ['https', 'http', 'data'],
      allowedStyles: {
        '*': {
          'text-align': [/^(left|right|center|justify)$/],
          'font-weight': [/^(bold|normal)$/],
          'font-style': [/^(italic|normal)$/]
        }
      }
    });
  }

  async registerContest(contestId: number, mode: 'regular' | 'virtual', rated = true): Promise<RegisterResult> {
    if (!this.browserConnected) throw new Error('官网报名需要连接浏览器辅助扩展。');
    return this.browser!.registerContest(contestId, mode, rated);
  }

  async getContestRegistrationStatuses(contestIds: number[]): Promise<ContestRegistrationStatus[]> {
    if (!this.browserConnected) throw new Error('同步官网报名状态需要连接浏览器辅助扩展。');
    return this.browser!.getContestRegistrationStatuses(contestIds);
  }

  async submit(key: ProblemKey, source: string, language: string, cookie: string, area: ProblemArea = 'problemset'): Promise<SubmitResult> {
    if (this.browserConnected) return this.browser!.submit(key, source, language, area);
    const submitPath = area === 'contest' ? `/contest/${key.contestId}/submit` : '/problemset/submit';
    const pageUrl = `https://codeforces.com${submitPath}?locale=en`;
    const headers = { Cookie: cookie, Referer: `https://codeforces.com${submitPath}` };
    let page: { html: string; response: Response };
    try {
      page = await this.fetchText(pageUrl, { headers });
    } catch (error) {
      if (error instanceof WebsiteHttpError && (error.status === 403 || error.status === 429)) {
        throw new Error(`Codeforces 官网返回 HTTP ${error.status}，自动提交被 Cloudflare 拦截。请使用题面上的“网页提交”；不要频繁重试。`);
      }
      throw error;
    }
    const $ = cheerio.load(page.html);
    const formElement = $('form.submit-form, form[action*="submit"]').first();
    const csrf = $('input[name="csrf_token"]').first().attr('value');
    if (!formElement.length || !csrf || /login|enter your handle/i.test(page.html) && !$('.submit-form').length) {
      throw new Error('登录会话无效或已过期，请重新设置 JSESSIONID Cookie。');
    }
    const action = new URL(formElement.attr('action') || pageUrl, pageUrl);
    if (action.origin !== new URL(pageUrl).origin || action.pathname !== submitPath) {
      throw new Error('Codeforces 提交表单地址异常，已阻止发送源码。请刷新官网提交页后重试。');
    }
    const hidden = (name: string): string => $(`input[name="${name}"]`).first().attr('value') ?? '';
    const form = new URLSearchParams({
      csrf_token: csrf,
      ftaa: hidden('ftaa'),
      bfaa: hidden('bfaa'),
      _tta: hidden('_tta'),
      action: 'submitSolutionFormSubmitted',
      ...(area === 'contest' ? { submittedProblemIndex: key.index } : { submittedProblemCode: `${key.contestId}${key.index}` }),
      programTypeId: language,
      source,
      tabSize: '4',
      sourceFile: '',
      sourceCodeConfirmed: 'true',
      doNotShowWarningAgain: 'on'
    });
    const result = await this.fetchText(action.href, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      redirect: 'follow'
    });
    const $$ = cheerio.load(result.html);
    const pageError = $$('.error, .alert-danger').first().text().trim();
    if (pageError) throw new Error(`提交被 Codeforces 拒绝：${pageError}`);
    const idText = $$('[data-submission-id]').first().attr('data-submission-id')
      ?? result.html.match(/submissionId["'=:\s]+(\d+)/i)?.[1];
    if (idText) return { submissionId: Number(idText) };
    if ($$('form.submit-form, form[action*="submit"]').length) {
      throw new Error('Codeforces 重新返回了提交表单，网站未创建提交记录。请重新加载登录会话后重试；若仍失败，请使用网页提交。');
    }
    throw new Error('提交响应中没有提交记录或可靠提交 ID，网站未确认接受代码。请先在网页提交记录中确认，不要重复提交。');
  }
}
