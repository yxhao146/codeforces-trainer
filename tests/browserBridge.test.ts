import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

interface HarnessOptions {
  readPage?: (call: number) => Record<string, unknown>;
  readPageDocument?: { bodyText: string; links?: string[] };
  submitResults?: Array<Record<string, unknown>>;
  liveSubmit?: { action?: string; submissionId?: number; returnedForm?: boolean };
  registration?: { action?: string; pageError?: string; returnedButton?: boolean; buttonText?: string; responseUrl?: string; unratedOption?: boolean };
}

function createHarness(options: HarnessOptions = {}) {
  const source = readFileSync('browser-extension/background.js', 'utf8');
  const updates: Array<Record<string, unknown>> = [];
  const createdUrls: string[] = [];
  const removed: number[] = [];
  const fetchCalls: Array<{ url: string; init: { body: string } }> = [];
  const submitResults = [...(options.submitResults ?? [])];
  let readCalls = 0;
  let closed = false;
  const tab = { id: 7, windowId: 3, status: 'complete' };
  const chrome = {
    storage: { local: { get: async () => ({}) } },
    runtime: {
      onMessage: { addListener: () => undefined },
      onInstalled: { addListener: () => undefined },
      onStartup: { addListener: () => undefined }
    },
    alarms: {
      create: () => undefined,
      onAlarm: { addListener: () => undefined }
    },
    tabs: {
      create: async (options: { url: string }) => { createdUrls.push(options.url); closed = false; return { ...tab }; },
      get: async () => {
        if (closed) throw new Error('No tab');
        return { ...tab };
      },
      update: async (_id: number, update: Record<string, unknown>) => {
        updates.push(update);
        return { ...tab, ...update };
      },
      remove: async (id: number) => {
        removed.push(id);
        closed = true;
      }
    },
    windows: { update: async () => undefined },
    scripting: {
      executeScript: async (request: { args?: unknown[]; func?: (argument: unknown) => Promise<Record<string, unknown>> }) => {
        if (request.args) {
          if (options.registration) {
            const buttonText = options.registration.buttonText ?? 'Start virtual contest';
            const button = { name: '', value: buttonText, textContent: buttonText };
            const registration = request.args?.[0] as { contestId: number; mode: 'regular' | 'virtual' };
            const registrationId = registration.contestId;
            const defaultAction = registration.mode === 'virtual' ? `/contestRegistration/${registrationId}/virtual/true` : `/contestRegistration/${registrationId}`;
            const unratedInput = { checked: false, labels: [{ textContent: 'Non-rated participation' }], closest: () => null };
            const form = {
              getAttribute: () => options.registration?.action ?? defaultAction,
              querySelectorAll: (selector: string) => selector === 'button, input[type="submit"]' ? [button]
                : selector === 'input[type="radio"], input[type="checkbox"]' && options.registration?.unratedOption ? [unratedInput] : [],
              elements: { startDay: { value: '' }, startTime: { value: '' } }
            };
            const responseDocument = {
              title: 'Contest - Codeforces',
              querySelector: (selector: string) => selector === '.error, .alert-danger' && options.registration?.pageError
                ? { textContent: options.registration.pageError } : null,
              querySelectorAll: (selector: string) => selector === 'form' && options.registration?.returnedButton ? [form] : []
            };
            context.document = { querySelectorAll: (selector: string) => selector === 'form' ? [form] : selector === 'button, input[type="submit"]' ? [button] : [] };
            context.location = { href: 'https://codeforces.com/contest/1900?locale=en', origin: 'https://codeforces.com' };
            context.FormData = class {
              constructor(_form: unknown) {}
              entries() {
                const action = registration.mode === 'virtual' ? 'formSubmitted' : 'contestRegistrationSubmitted';
                const fields = [['csrf_token', 'registration-csrf'], ['action', action], ['startDay', form.elements.startDay.value], ['startTime', form.elements.startTime.value]];
                if (unratedInput.checked) fields.push(['participationType', 'UNRATED']);
                return fields[Symbol.iterator]();
              }
              append() {}
            };
            context.fetch = async (url: string, init: { body: string }) => {
              fetchCalls.push({ url, init });
              const responseUrl = options.registration?.responseUrl
                ?? (registration.mode === 'virtual' ? `https://codeforces.com/contest/${registrationId}?locale=en` : url);
              return { ok: true, status: 200, url: responseUrl, text: async () => '<html>registered</html>' };
            };
            context.DOMParser = class { parseFromString() { return responseDocument; } };
            return [{ result: await request.func!(request.args[0]) }];
          }
          if (!options.liveSubmit) return [{ result: submitResults.shift() }];
          const values: Record<string, string> = { csrf_token: 'body-csrf', ftaa: 'ftaa-value', bfaa: 'bfaa-value', _tta: '174' };
          context.document = {
            querySelector: (selector: string) => {
              if (selector === 'form.submit-form') return { getAttribute: () => options.liveSubmit?.action ?? '?adcd1e=dynamic&csrf_token=query-csrf' };
              const name = selector.match(/^input\[name="([^"]+)"\]$/)?.[1];
              return name ? { value: values[name] ?? '' } : null;
            }
          };
          const submitPath = request.args?.[0] && (request.args[0] as { area?: string }).area === 'contest'
            ? `/contest/${(request.args[0] as { key: { contestId: number } }).key.contestId}/submit`
            : '/problemset/submit';
          context.location = { href: `https://codeforces.com${submitPath}?locale=en`, origin: 'https://codeforces.com' };
          context.fetch = async (url: string, init: { body: string }) => {
            fetchCalls.push({ url, init });
            return { ok: true, status: 200, url, text: async () => '<html>status</html>' };
          };
          context.DOMParser = class {
            parseFromString() {
              return {
                title: 'Status - Codeforces',
                querySelector: (selector: string) => {
                  if (selector === '[data-submission-id]' && options.liveSubmit?.submissionId) {
                    return { getAttribute: () => String(options.liveSubmit?.submissionId) };
                  }
                  if (selector === 'form.submit-form, form[action*="submit"]' && options.liveSubmit?.returnedForm) return {};
                  return null;
                }
              };
            }
          };
          return [{ result: await request.func!(request.args[0]) }];
        }
        readCalls += 1;
        if (options.readPageDocument) {
          context.document = {
            title: 'Contest',
            body: { innerText: options.readPageDocument.bodyText },
            querySelector: () => null,
            querySelectorAll: (selector: string) => selector === 'a[href*="/contestRegistration/"]'
              ? (options.readPageDocument?.links ?? []).map(textContent => ({ textContent, getAttribute: () => '' })) : []
          };
          context.location = { pathname: '/contests/2293' };
          return [{ result: await request.func!({}) }];
        }
        const page = options.readPage?.(readCalls) ?? { title: 'Problem', statement: '<div>statement</div>', challenge: false };
        if (page.error) throw new Error(String(page.error));
        return [{ result: page }];
      }
    }
  };
  const context = vm.createContext({
    chrome,
    console,
    URL,
    URLSearchParams,
    DOMParser: class {},
    FormData: class {},
    setTimeout: (callback: () => void) => {
      callback();
      return 0;
    }
  }) as vm.Context & {
    statementRequest: (message: unknown) => Promise<string>;
    readPage: (tabId: number) => Promise<{ regularRegistration: string; regularRated?: boolean }>;
    submitRequest: (message: unknown) => Promise<{ submissionId?: number }>;
    registerRequest: (message: unknown) => Promise<{ registered?: boolean; alreadyRegistered?: boolean; startedAt?: number; resumed?: boolean; remainingSeconds?: number }>;
    registrationStatusesRequest: (message: unknown) => Promise<Array<{ contestId: number; registered: boolean; rated?: boolean }>>;
    FormData: unknown;
  };
  vm.runInContext(source, context);
  return { context, updates, createdUrls, removed, fetchCalls };
}

const statementMessage = { key: { contestId: 1900, index: 'A' } };

test('人机验证出现后切到前台，验证成功继续读取并关闭标签页', async () => {
  const harness = createHarness({
    readPage: call => call === 1
      ? { title: 'Just a moment...', statement: '', challenge: true }
      : { title: '1900A', statement: '<div>statement</div>', challenge: false }
  });
  const html = await harness.context.statementRequest(statementMessage);
  assert.equal(html, '<div>statement</div>');
  assert.equal(harness.updates.some(update => update.active === true), true);
  assert.deepEqual(harness.removed, [7]);
});

test('人机验证超时后保留标签页供用户继续操作', async () => {
  const harness = createHarness({
    readPage: () => ({ title: 'Just a moment...', statement: '', challenge: true })
  });
  await assert.rejects(harness.context.statementRequest(statementMessage), /验证超时/);
  assert.deepEqual(harness.removed, []);
});

test('页面跳转导致注入失败时重试，而不是立即失败', async () => {
  const harness = createHarness({
    readPage: call => call === 1
      ? { error: 'The frame was removed' }
      : { title: '1900A', statement: '<div>statement</div>', challenge: false }
  });
  assert.equal(await harness.context.statementRequest(statementMessage), '<div>statement</div>');
  assert.deepEqual(harness.removed, [7]);
});

test('提交响应触发验证时显示页面，验证后重试提交', async () => {
  const harness = createHarness({
    readPage: () => ({ title: 'Submit', hasSubmitForm: true, challenge: false }),
    submitResults: [{ challenge: true }, { submissionId: 12345 }]
  });
  const result = await harness.context.submitRequest({
    ...statementMessage,
    source: 'int main() {}',
    language: '54'
  });
  assert.equal(result.submissionId, 12345);
  assert.equal(harness.updates.some(update => update.active === true), true);
  assert.equal(harness.updates.some(update => typeof update.url === 'string'), true);
  assert.deepEqual(harness.removed, [7]);
});

test('浏览器提交使用真实动态 action 并携带 _tta', async () => {
  const harness = createHarness({
    readPage: () => ({ title: 'Submit', hasSubmitForm: true, challenge: false }),
    liveSubmit: { submissionId: 12345 }
  });
  const result = await harness.context.submitRequest({
    ...statementMessage,
    source: 'int main() {}',
    language: '54'
  });
  assert.equal(result.submissionId, 12345);
  assert.equal(harness.fetchCalls.length, 1);
  assert.equal(harness.fetchCalls[0]?.url, 'https://codeforces.com/problemset/submit?adcd1e=dynamic&csrf_token=query-csrf');
  const body = new URLSearchParams(harness.fetchCalls[0]?.init.body);
  assert.equal(body.get('_tta'), '174');
  assert.equal(body.get('csrf_token'), 'body-csrf');
  assert.equal(body.get('submittedProblemCode'), '1900A');
});

test('浏览器提交拒绝向异常表单地址发送源码', async () => {
  const harness = createHarness({
    readPage: () => ({ title: 'Submit', hasSubmitForm: true, challenge: false }),
    liveSubmit: { action: 'https://example.com/collect', submissionId: 12345 }
  });
  await assert.rejects(harness.context.submitRequest({
    ...statementMessage,
    source: 'secret source',
    language: '54'
  }), /已阻止发送源码/);
  assert.equal(harness.fetchCalls.length, 0);
});

test('浏览器返回提交表单时明确报告未创建提交记录', async () => {
  const harness = createHarness({
    readPage: () => ({ title: 'Submit', hasSubmitForm: true, challenge: false }),
    liveSubmit: { returnedForm: true }
  });
  await assert.rejects(harness.context.submitRequest({
    ...statementMessage,
    source: 'int main() {}',
    language: '54'
  }), /网站未创建提交记录/);
});

test('浏览器真实比赛提交使用 contest 动态 action 和题内索引', async () => {
  const harness = createHarness({
    readPage: () => ({ title: 'Submit', hasSubmitForm: true, challenge: false }),
    liveSubmit: { submissionId: 23456 }
  });
  const result = await harness.context.submitRequest({
    ...statementMessage, source: 'int main() {}', language: '54', area: 'contest'
  });
  assert.equal(result.submissionId, 23456);
  assert.equal(harness.fetchCalls[0]?.url, 'https://codeforces.com/contest/1900/submit?adcd1e=dynamic&csrf_token=query-csrf');
  const body = new URLSearchParams(harness.fetchCalls[0]?.init.body);
  assert.equal(body.get('submittedProblemIndex'), 'A');
});

test('官网虚拟赛报名使用页面真实表单和 CSRF 字段', async () => {
  const harness = createHarness({
    readPage: () => ({ title: 'Contest', registrationButtons: ['Start virtual contest'], challenge: false }),
    registration: {}
  });
  const result = await harness.context.registerRequest({ contestId: 1900, mode: 'virtual' });
  assert.equal(result.registered, true);
  assert.equal(harness.createdUrls[0], 'https://codeforces.com/contest/1900/virtual?locale=en');
  assert.equal(harness.fetchCalls[0]?.url, 'https://codeforces.com/contestRegistration/1900/virtual/true');
  const body = new URLSearchParams(harness.fetchCalls[0]?.init.body);
  assert.equal(body.get('csrf_token'), 'registration-csrf');
  assert.equal(body.get('action'), 'formSubmitted');
  assert.match(body.get('startDay')!, /^[A-Z][a-z]{2}\/\d{2}\/\d{4}$/);
  assert.match(body.get('startTime')!, /^\d{2}:\d{2}$/);
  assert.ok(result.startedAt && result.startedAt > Date.now());
  assert.deepEqual(harness.removed, [7]);
});

test('虚拟赛注册进入 countdown 页也确认成功', async () => {
  const harness = createHarness({
    readPage: () => ({ title: 'Virtual participation', registrationButtons: ['Register for virtual participation'], challenge: false }),
    registration: { buttonText: 'Register for virtual participation', responseUrl: 'https://codeforces.com/contest/1900/countdown' }
  });
  const result = await harness.context.registerRequest({ contestId: 1900, mode: 'virtual' });
  assert.equal(result.registered, true);
});

test('已进行中的官网虚拟赛按剩余时间恢复而不重复注册', async () => {
  const harness = createHarness({
    readPage: () => ({ title: 'Dashboard', registrationButtons: [], virtualRemainingSeconds: 7000, challenge: false })
  });
  const result = await harness.context.registerRequest({ contestId: 1900, mode: 'virtual' });
  assert.equal(result.resumed, true);
  assert.equal(result.remainingSeconds, 7000);
  assert.equal(harness.fetchCalls.length, 0);
});

test('虚拟赛未跳回比赛页时不误报官网开始成功', async () => {
  const harness = createHarness({
    readPage: () => ({ title: 'Virtual participation', registrationButtons: ['Start virtual contest'], challenge: false }),
    registration: { responseUrl: 'https://codeforces.com/contest/1900/virtual?locale=en' }
  });
  await assert.rejects(harness.context.registerRequest({ contestId: 1900, mode: 'virtual' }), /未能确认官网虚拟赛已开始/);
  assert.equal(harness.fetchCalls.length, 1);
});

test('虚拟参赛入口不被当作正式开始按钮', async () => {
  const harness = createHarness({
    readPage: () => ({ title: 'Contest', registrationButtons: ['Virtual participation'], challenge: false }),
    registration: { buttonText: 'Virtual participation' }
  });
  await assert.rejects(harness.context.registerRequest({ contestId: 1900, mode: 'virtual' }), /未找到虚拟参赛按钮/);
  assert.equal(harness.fetchCalls.length, 0);
});

test('官网报名拒绝异常表单地址', async () => {
  const harness = createHarness({
    readPage: () => ({ title: 'Contest', registrationButtons: ['Start virtual contest'], challenge: false }),
    registration: { action: 'https://example.com/collect' }
  });
  await assert.rejects(harness.context.registerRequest({ contestId: 1900, mode: 'virtual' }), /已阻止操作/);
  assert.equal(harness.fetchCalls.length, 0);
});

test('虚拟赛报名拒绝真实比赛的同源表单地址', async () => {
  const harness = createHarness({
    readPage: () => ({ title: 'Contest', registrationButtons: ['Start virtual contest'], challenge: false }),
    registration: { action: '/contestRegistration/1900' }
  });
  await assert.rejects(
    harness.context.registerRequest({ contestId: 1900, mode: 'virtual' }),
    /实际：https:\/\/codeforces\.com\/contestRegistration\/1900；预期：https:\/\/codeforces\.com\/contestRegistration\/1900\/virtual\/true/
  );
  assert.equal(harness.fetchCalls.length, 0);
});

test('官网仍显示报名按钮时不误报成功，已报名响应按幂等成功处理', async () => {
  const pending = createHarness({
    readPage: () => ({ title: 'Contest', registrationButtons: ['Start virtual contest'], challenge: false }),
    registration: { returnedButton: true }
  });
  await assert.rejects(pending.context.registerRequest({ contestId: 1900, mode: 'virtual' }), /未能确认报名成功/);

  const existing = createHarness({
    readPage: () => ({ title: 'Contest', registrationButtons: ['Start virtual contest'], challenge: false }),
    registration: { pageError: 'You are already registered for the contest' }
  });
  const result = await existing.context.registerRequest({ contestId: 1900, mode: 'virtual' });
  assert.equal(result.alreadyRegistered, true);
});

test('真实比赛直接打开独立报名页，不依赖比赛详情页按钮', async () => {
  const harness = createHarness({
    readPage: () => ({ title: 'Contest registration', registrationButtons: ['Register'], challenge: false }),
    registration: { buttonText: 'Register' }
  });
  const result = await harness.context.registerRequest({ contestId: 2294, mode: 'regular' });
  assert.equal(result.registered, true);
  assert.equal(harness.createdUrls[0], 'https://codeforces.com/contestRegistration/2294?locale=en');
  assert.equal(harness.fetchCalls[0]?.url, 'https://codeforces.com/contestRegistration/2294');
});

test('真实比赛打星报名选择官网 non-rated 表单项', async () => {
  const harness = createHarness({
    readPage: () => ({ title: 'Contest registration', registrationButtons: ['Register'], challenge: false }),
    registration: { buttonText: 'Register', unratedOption: true }
  });
  const result = await harness.context.registerRequest({ contestId: 2295, mode: 'regular', rated: false });
  assert.equal(result.registered, true);
  const body = new URLSearchParams(harness.fetchCalls[0]?.init.body);
  assert.equal(body.get('participationType'), 'UNRATED');
  assert.equal(body.get('action'), 'contestRegistrationSubmitted');
});

test('官网未开放打星时拒绝提交而不是回退为计分报名', async () => {
  const harness = createHarness({
    readPage: () => ({ title: 'Contest registration', registrationButtons: ['Register'], challenge: false }),
    registration: { buttonText: 'Register', unratedOption: false }
  });
  await assert.rejects(
    harness.context.registerRequest({ contestId: 2295, mode: 'regular', rated: false }),
    /未开放打星报名/
  );
  assert.equal(harness.fetchCalls.length, 0);
});

test('批量同步官网正式报名与未报名状态', async () => {
  const harness = createHarness({
    readPage: call => ({ title: 'Contest', contestId: call === 1 ? 2295 : 2296, regularRegistration: call === 1 ? 'registered' : 'unregistered', regularRated: call === 1 ? false : undefined, login: false, challenge: false })
  });
  const result = await harness.context.registrationStatusesRequest({ contestIds: [2295, 2296] });
  assert.deepEqual(JSON.parse(JSON.stringify(result)), [{ contestId: 2295, registered: true, rated: false }, { contestId: 2296, registered: false }]);
  assert.deepEqual(harness.createdUrls, [
    'https://codeforces.com/contests/2295?locale=en',
    'https://codeforces.com/contests/2296?locale=en'
  ]);
  assert.deepEqual(harness.removed, [7, 7]);
});

test('官网已报名时重复操作按幂等成功处理且不提交表单', async () => {
  const harness = createHarness({
    readPage: () => ({ title: 'Contest registration', regularRegistration: 'registered', registrationButtons: [], challenge: false }),
    registration: { buttonText: 'Register' }
  });
  const result = await harness.context.registerRequest({ contestId: 2295, mode: 'regular', rated: false });
  assert.equal(result.registered, true);
  assert.equal(result.alreadyRegistered, true);
  assert.equal(harness.fetchCalls.length, 0);
});

test('官网 Registration completed 横幅用于同步打星报名状态', async () => {
  const harness = createHarness({
    readPageDocument: {
      bodyText: 'You are registered for the contest "Codeforces Round 1140 (Div. 3)" in the UNRATED mode. Switch to the RATED mode Registration completed'
    }
  });
  const page = await harness.context.readPage(7);
  assert.equal(page.regularRegistration, 'registered');
  assert.equal(page.regularRated, false);
});

test('其他比赛的侧栏完成提示不会误报本场已报名', async () => {
  const harness = createHarness({
    readPageDocument: {
      bodyText: 'You are registered for the contest "Codeforces Round 1140 (Div. 3)" in the UNRATED mode. Registration completed Educational Codeforces Round 197 Register »',
      links: ['Register »']
    }
  });
  const page = await harness.context.readPage(7);
  assert.equal(page.regularRegistration, 'unregistered');
});

test('官网跳转到其他比赛时拒绝套用其报名状态', async () => {
  const harness = createHarness({
    readPage: () => ({ title: 'Other contest', contestId: 2295, regularRegistration: 'registered', regularRated: false, login: false, challenge: false })
  });
  await assert.rejects(
    harness.context.registrationStatusesRequest({ contestIds: [2296] }),
    /未找到比赛报名状态/
  );
});
