const BRIDGE_URL = 'ws://127.0.0.1:32123';
let socket;
let connected = false;
let queue = Promise.resolve();

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function connect() {
  const { bridgeToken } = await chrome.storage.local.get('bridgeToken');
  if (!bridgeToken) return;
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
  socket = new WebSocket(BRIDGE_URL);
  socket.onopen = () => socket.send(JSON.stringify({ type: 'hello', token: bridgeToken }));
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.type === 'ready') {
      connected = true;
      return;
    }
    if (!message.id) return;
    queue = queue.then(() => handleRequest(message)).catch(() => undefined);
  };
  socket.onclose = () => {
    connected = false;
    socket = undefined;
  };
  socket.onerror = () => { connected = false; };
}

async function reconnect() {
  if (socket) socket.close();
  connected = false;
  await connect();
  await sleep(500);
  return { connected };
}

const verificationTabs = new Set();

async function waitForTab(tabId) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === 'complete') return;
    await sleep(500);
  }
  throw new Error('Codeforces 页面加载超时');
}

async function readPage(tabId) {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => ({
      statement: document.querySelector('.problem-statement')?.outerHTML || '',
      title: document.title,
      contestId: Number(location.pathname.match(/^\/contests?\/(\d+)/)?.[1]) || undefined,
      login: Boolean(document.querySelector('a[href*="/login"], a[href*="/enter"], input[name="handleOrEmail"]')),
      hasSubmitForm: Boolean(document.querySelector('form.submit-form, form[action*="submit"]')),
      registrationButtons: Array.from(document.querySelectorAll('form')).flatMap(form =>
        Array.from(form.querySelectorAll('button, input[type="submit"]')).map(button => button.value || button.textContent || '')
      ),
      regularRated: (() => {
        const match = (document.body?.innerText || '').match(/You are registered for the contest[\s\S]*?\bin the\s+(UNRATED|RATED)\s+mode/i);
        return match ? match[1].toUpperCase() === 'RATED' : undefined;
      })(),
      regularRegistration: (() => {
        const currentContestId = location.pathname.match(/^\/(?:contests?|contestRegistration)\/(\d+)/)?.[1];
        const links = Array.from(document.querySelectorAll('a[href*="/contestRegistration/"]')).filter(link => {
          const contestId = (link.getAttribute('href') || '').match(/contestRegistration\/(\d+)/)?.[1];
          return !currentContestId || !contestId || contestId === currentContestId;
        });
        const pageError = document.querySelector('.error, .alert-danger')?.textContent || '';
        if (/already\s+registered|已经.*报名/i.test(pageError)) return 'registered';
        if (links.some(link => /register/i.test(link.textContent || '') && !/unregister/i.test(link.textContent || ''))) return 'unregistered';
        if (links.some(link => /unregister/i.test(link.textContent || ''))) return 'registered';
        const pageText = document.body?.innerText || '';
        if (/You are registered for the contest/i.test(pageText)) return 'registered';
        return 'unknown';
      })(),
      challenge: /just a moment|verify you are human|checking your browser|attention required/i.test(document.title)
        || Boolean(document.querySelector('#challenge-form, .cf-turnstile, iframe[src*="challenges.cloudflare.com"]')),
      virtualRemainingSeconds: (() => {
        const panel = Array.from(document.querySelectorAll('table')).find(table => /Contest is running/i.test(table.textContent || '') && /Virtual Participation/i.test(table.textContent || ''));
        const match = panel?.textContent?.match(/(\d+):([0-5]\d):([0-5]\d)/);
        return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : undefined;
      })()
    })
  });
  return result.result;
}

async function focusVerificationTab(tabId) {
  verificationTabs.add(tabId);
  const tab = await chrome.tabs.update(tabId, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
}

async function waitForVerifiedPage(tabId, isReady, readyDescription) {
  for (let attempt = 0; attempt < 80; attempt++) {
    let page;
    try {
      page = await readPage(tabId);
    } catch (error) {
      try {
        await chrome.tabs.get(tabId);
      } catch {
        throw new Error('Codeforces 标签页已关闭，请重试。');
      }
      // 验证完成后的跳转可能恰好发生在脚本注入时，下一轮再读取。
      await sleep(1000);
      continue;
    }
    if (isReady(page)) return page;
    if (page.challenge) {
      if (!verificationTabs.has(tabId)) await focusVerificationTab(tabId);
      await sleep(1000);
      continue;
    }
    throw new Error(`浏览器未找到${readyDescription}（${page.title || '无标题'}）。请确认已在 Edge 登录 Codeforces。`);
  }
  throw new Error('等待 Codeforces 人机验证超时。验证页面已在 Edge 中打开并保留，请完成后重试。');
}

async function finishTab(tabId, succeeded) {
  const keepOpen = !succeeded && verificationTabs.has(tabId);
  verificationTabs.delete(tabId);
  if (!keepOpen) await chrome.tabs.remove(tabId).catch(() => undefined);
}

async function statementRequest(message) {
  const tab = await chrome.tabs.create({
    url: message.area === 'contest'
      ? `https://codeforces.com/contest/${message.key.contestId}/problem/${encodeURIComponent(message.key.index)}?locale=en`
      : `https://codeforces.com/problemset/problem/${message.key.contestId}/${encodeURIComponent(message.key.index)}?locale=en`,
    active: false
  });
  let succeeded = false;
  try {
    await waitForTab(tab.id);
    const page = await waitForVerifiedPage(tab.id, candidate => candidate.statement, '题面');
    succeeded = true;
    return page.statement;
  } finally {
    await finishTab(tab.id, succeeded);
  }
}

async function submitInPage(message) {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId: message.tabId },
    func: async ({ key, source, language, area }) => {
      const form = document.querySelector('form.submit-form') || document.querySelector('form[action*="submit"]');
      const csrf = document.querySelector('input[name="csrf_token"]')?.value;
      if (!form || !csrf) return { error: '未找到已登录的提交表单，请先在 Edge 登录 Codeforces。' };
      const submitPath = area === 'contest' ? `/contest/${key.contestId}/submit` : '/problemset/submit';
      const action = new URL(form.getAttribute('action') || `${submitPath}?locale=en`, location.href);
      if (action.origin !== location.origin || action.pathname !== submitPath) {
        return { error: 'Codeforces 提交表单地址异常，已阻止发送源码。请刷新官网提交页后重试。' };
      }
      const hidden = name => document.querySelector(`input[name="${name}"]`)?.value || '';
      const body = new URLSearchParams({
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
      const response = await fetch(action.href, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
      });
      const html = await response.text();
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const challenge = /just a moment|verify you are human|checking your browser|attention required/i.test(doc.title)
        || Boolean(doc.querySelector('#challenge-form, .cf-turnstile, iframe[src*="challenges.cloudflare.com"]'));
      if (challenge) return { challenge: true };
      const pageError = doc.querySelector('.error, .alert-danger')?.textContent?.trim();
      if (!response.ok || pageError) return { error: pageError || `提交返回 HTTP ${response.status}` };
      const idText = doc.querySelector('[data-submission-id]')?.getAttribute('data-submission-id')
        || html.match(/submissionId["'=:\s]+(\d+)/i)?.[1];
      if (idText) return { submissionId: Number(idText) };
      if (/\/login(?:[/?]|$)/i.test(response.url) || doc.querySelector('input[name="handleOrEmail"]')) {
        return { error: 'Codeforces 登录状态已失效，网站未创建提交。请在 Edge 重新登录后重试。' };
      }
      if (doc.querySelector('form.submit-form, form[action*="submit"]')) {
        return { error: 'Codeforces 重新返回了提交表单，网站未创建提交记录。请重新加载 Edge 辅助扩展后重试；若仍失败，请使用网页提交。' };
      }
      return { error: '提交响应中没有提交记录或可靠提交 ID，网站未确认接受代码。请先在网页提交记录中确认，不要重复提交。' };
    },
    args: [{ key: message.key, source: message.source, language: message.language, area: message.area }]
  });
  return result.result;
}

async function submitRequest(message) {
  const submitUrl = message.area === 'contest'
    ? `https://codeforces.com/contest/${message.key.contestId}/submit?locale=en`
    : 'https://codeforces.com/problemset/submit?locale=en';
  const tab = await chrome.tabs.create({ url: submitUrl, active: false });
  let succeeded = false;
  try {
    await waitForTab(tab.id);
    await waitForVerifiedPage(tab.id, page => page.hasSubmitForm, '已登录的提交表单');
    let result = await submitInPage({ ...message, tabId: tab.id });
    if (result.challenge) {
      // fetch 返回的验证 HTML 不会自动显示，重新导航让用户能看到并完成验证。
      await focusVerificationTab(tab.id);
      await chrome.tabs.update(tab.id, { url: submitUrl });
      await waitForTab(tab.id);
      await waitForVerifiedPage(tab.id, page => page.hasSubmitForm, '已登录的提交表单');
      result = await submitInPage({ ...message, tabId: tab.id });
    }
    if (result.challenge) throw new Error('提交仍被人机验证拦截，请在 Edge 完成验证后重试。');
    if (result.error) throw new Error(result.error);
    succeeded = true;
    return result;
  } finally {
    await finishTab(tab.id, succeeded);
  }
}

function matchesRegistrationButton(text, mode) {
  if (mode === 'virtual') return /start\s+virtual\s+contest|register\s+for\s+virtual\s+participation/i.test(text);
  return /register|registration/i.test(text) && !/practice|virtual|unregister/i.test(text);
}

async function registerInPage(message) {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId: message.tabId },
    func: async ({ contestId, mode, rated }) => {
      const isUnrated = text => /non[-\s]?rated|unrated|unofficial|不计(?:入)?\s*rating|打星/i.test(text);
      const matches = text => mode === 'virtual'
        ? /start\s+virtual\s+contest|register\s+for\s+virtual\s+participation/i.test(text)
        : /register|registration/i.test(text) && !/practice|virtual|unregister/i.test(text);
      const findTarget = root => {
        for (const form of root.querySelectorAll('form')) {
          const candidates = Array.from(form.querySelectorAll('button, input[type="submit"]'))
            .filter(candidate => matches(candidate.value || candidate.textContent || ''));
          const button = mode === 'regular'
            ? candidates.find(candidate => rated === false && isUnrated(candidate.value || candidate.textContent || ''))
              ?? candidates.find(candidate => !isUnrated(candidate.value || candidate.textContent || ''))
            : candidates[0];
          if (button) return { form, button };
        }
        return undefined;
      };
      const target = findTarget(document);
      if (!target) return { error: '未找到官网报名表单。请确认已登录，并检查比赛是否开放此参赛方式。' };
      if (mode === 'regular' && rated === false && !isUnrated(target.button.value || target.button.textContent || '')) {
        let found = false;
        for (const input of target.form.querySelectorAll('input[type="radio"], input[type="checkbox"]')) {
          const label = input.labels?.length
            ? Array.from(input.labels).map(item => item.textContent || '').join(' ')
            : input.closest('label')?.textContent || '';
          if (!isUnrated(label)) continue;
          input.checked = true;
          found = true;
          break;
        }
        if (!found) {
          for (const select of target.form.querySelectorAll('select')) {
            const option = Array.from(select.options).find(candidate => isUnrated(candidate.textContent || ''));
            if (!option) continue;
            select.value = option.value;
            found = true;
            break;
          }
        }
        if (!found) return { error: '该比赛或当前账号未开放打星报名（non-rated）。请改用计分报名，或在官网检查可选报名方式。' };
      }
      const action = new URL(target.form.getAttribute('action') || location.href, location.href);
      const expectedPath = mode === 'virtual' ? `/contestRegistration/${contestId}/virtual/true` : `/contestRegistration/${contestId}`;
      if (action.origin !== location.origin || action.pathname !== expectedPath) {
        return { error: `Codeforces 报名表单地址异常，已阻止操作（实际：${action.origin}${action.pathname}；预期：${location.origin}${expectedPath}）。请确认浏览器辅助扩展已更新。` };
      }
      let startedAt;
      if (mode === 'virtual') {
        const start = new Date(Date.now() + 90_000);
        start.setSeconds(0, 0);
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        target.form.elements.startDay.value = `${months[start.getMonth()]}/${String(start.getDate()).padStart(2, '0')}/${start.getFullYear()}`;
        target.form.elements.startTime.value = `${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`;
        startedAt = start.getTime();
      }
      const fields = new FormData(target.form);
      if (target.button.name) fields.append(target.button.name, target.button.value || '');
      const body = new URLSearchParams();
      for (const [name, value] of fields.entries()) {
        if (typeof value === 'string') body.append(name, value);
      }
      const response = await fetch(action.href, {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
      });
      const html = await response.text();
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const challenge = /just a moment|verify you are human|checking your browser|attention required/i.test(doc.title)
        || Boolean(doc.querySelector('#challenge-form, .cf-turnstile, iframe[src*="challenges.cloudflare.com"]'));
      if (challenge) return { challenge: true };
      const pageError = doc.querySelector('.error, .alert-danger')?.textContent?.trim() || '';
      if (/already\s+(?:registered|participating)|已经.*(?:报名|参赛)/i.test(pageError)) return { registered: true, alreadyRegistered: true };
      if (!response.ok || pageError) return { error: pageError || `报名返回 HTTP ${response.status}` };
      if (/\/login(?:[/?]|$)/i.test(response.url) || doc.querySelector('input[name="handleOrEmail"]')) {
        return { error: 'Codeforces 登录状态已失效，请先在浏览器重新登录。' };
      }
      if (findTarget(doc)) return { error: 'Codeforces 仍显示相同的报名按钮，未能确认报名成功。请在官网检查参赛状态。' };
      if (mode === 'virtual' && ![`/contest/${contestId}`, `/contest/${contestId}/countdown`].includes(new URL(response.url, action.href).pathname)) {
        return { error: 'Codeforces 未跳转到虚拟赛比赛页，未能确认官网虚拟赛已开始。插件不会创建本地比赛。' };
      }
      return { registered: true, startedAt };
    },
    args: [{ contestId: message.contestId, mode: message.mode, rated: message.rated !== false }]
  });
  return result.result;
}

async function registerRequest(message) {
  const contestUrl = message.mode === 'regular'
    ? `https://codeforces.com/contestRegistration/${message.contestId}?locale=en`
    : `https://codeforces.com/contest/${message.contestId}/virtual?locale=en`;
  const tab = await chrome.tabs.create({ url: contestUrl, active: false });
  let succeeded = false;
  try {
    await waitForTab(tab.id);
    const existing = await readPage(tab.id);
    if (message.mode === 'virtual' && existing.virtualRemainingSeconds !== undefined) {
      succeeded = true;
      return { registered: true, alreadyRegistered: true, resumed: true, remainingSeconds: existing.virtualRemainingSeconds };
    }
    if (message.mode === 'regular' && existing.regularRegistration === 'registered') {
      succeeded = true;
      return { registered: true, alreadyRegistered: true };
    }
    const isReady = page => (page.registrationButtons || []).some(text => matchesRegistrationButton(text, message.mode));
    await waitForVerifiedPage(tab.id, isReady, message.mode === 'virtual' ? '虚拟参赛按钮' : '真实比赛报名按钮');
    let result = await registerInPage({ ...message, tabId: tab.id });
    if (result.challenge) {
      await focusVerificationTab(tab.id);
      await chrome.tabs.update(tab.id, { url: contestUrl });
      await waitForTab(tab.id);
      await waitForVerifiedPage(tab.id, isReady, '报名表单');
      result = await registerInPage({ ...message, tabId: tab.id });
    }
    if (result.challenge) throw new Error('报名仍被人机验证拦截，请在浏览器完成验证后重试。');
    if (result.error) throw new Error(result.error);
    if (!result.registered) throw new Error('官网未确认报名结果，请在比赛页检查后再试。');
    succeeded = true;
    return result;
  } finally {
    await finishTab(tab.id, succeeded);
  }
}

async function registrationStatusRequest(contestId) {
  const tab = await chrome.tabs.create({ url: `https://codeforces.com/contests/${contestId}?locale=en`, active: false });
  let succeeded = false;
  try {
    await waitForTab(tab.id);
    const page = await waitForVerifiedPage(tab.id, candidate => candidate.contestId === contestId
      && ['registered', 'unregistered'].includes(candidate.regularRegistration), '比赛报名状态');
    if (page.login) throw new Error('Codeforces 登录状态已失效，未修改插件中的报名记录。请先在浏览器重新登录。');
    succeeded = true;
    return { contestId, registered: page.regularRegistration === 'registered', rated: page.regularRated };
  } finally {
    await finishTab(tab.id, succeeded);
  }
}

async function registrationStatusesRequest(message) {
  const results = [];
  for (const contestId of message.contestIds || []) results.push(await registrationStatusRequest(contestId));
  return results;
}

async function handleRequest(message) {
  try {
    const data = message.type === 'statement'
      ? await statementRequest(message)
      : message.type === 'submit' ? await submitRequest(message)
        : message.type === 'registrationStatuses' ? await registrationStatusesRequest(message) : await registerRequest(message);
    socket?.send(JSON.stringify({ id: message.id, ok: true, data }));
  } catch (error) {
    socket?.send(JSON.stringify({ id: message.id, ok: false, error: String(error.message || error) }));
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'status') {
    sendResponse({ connected });
  } else if (message.type === 'reconnect') {
    reconnect().then(sendResponse);
    return true;
  }
});
chrome.runtime.onInstalled.addListener(connect);
chrome.runtime.onStartup.addListener(connect);
chrome.alarms.create('bridge-reconnect', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(connect);
connect();
