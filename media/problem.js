const vscode = acquireVsCodeApi();
const key = window.codeforcesProblemKey;
const send = type => vscode.postMessage({ type, key });
const byId = id => document.getElementById(id);

byId('submit').onclick = () => send('submit');
byId('runSamples').onclick = () => send('runSamples');
byId('openSource').onclick = () => send('openSource');
byId('open').onclick = () => send('openExternal');
byId('reviewToggle').onclick = () => {
  const panel = byId('review-panel');
  panel.hidden = !panel.hidden;
  if (!panel.hidden) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
};
byId('translate').onclick = () => {
  const button = byId('translate');
  button.disabled = true; button.textContent = '正在翻译…'; send('translate');
};
const toggle = byId('toggle');
if (toggle) toggle.onclick = () => send('__toggle__');

let nextCopyRequest = 0;
const pendingCopies = new Map();
for (const button of document.querySelectorAll('.sample-copy')) {
  button.addEventListener('click', () => {
    const pre = button.closest('.sample-block')?.querySelector('pre');
    if (!pre) return;
    const requestId = ++nextCopyRequest;
    pendingCopies.set(requestId, button); button.disabled = true; button.textContent = '复制中…';
    const text = typeof pre.innerText === 'string' ? pre.innerText : (pre.textContent || '');
    vscode.postMessage({ type: 'copySample', key, requestId, text });
  });
}
function settleCopy(requestId, succeeded) {
  const button = pendingCopies.get(requestId);
  if (!button) return;
  pendingCopies.delete(requestId); button.disabled = false; button.textContent = succeeded ? '已复制' : '重试复制';
  if (succeeded) setTimeout(() => { if (button.isConnected) button.textContent = '复制'; }, 1400);
}
function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}
function renderRunResults(results) {
  const container = byId('run-results'); container.replaceChildren();
  results.forEach(result => {
    const labels = { passed: '通过', wrong: '输出不一致', timeout: '超时', error: '运行错误' };
    const card = node('article', `run-result ${result.status}`);
    card.append(node('strong', '', `样例 ${result.index} · ${labels[result.status] || result.status} · ${result.durationMs} ms`));
    if (result.error) card.append(node('p', 'run-error', result.error));
    if (result.status !== 'passed') {
      const grids = node('div', 'run-diff');
      const actual = node('div'); actual.append(node('span', '', '实际输出'), node('pre', '', result.actual || '（空）'));
      const expected = node('div'); expected.append(node('span', '', '期望输出'), node('pre', '', result.expected || '（空）'));
      grids.append(actual, expected); card.append(grids);
    }
    container.append(card);
  });
}
function fillReview(review) {
  byId('review-mistake').value = review.mistakeType || 'none';
  byId('review-complexity').value = review.complexity || '';
  byId('review-cause').value = review.cause || '';
  byId('review-solution').value = review.solution || '';
  byId('review-notes').value = review.notes || '';
}
fillReview(window.codeforcesReview || {});
byId('review-form').addEventListener('submit', event => {
  event.preventDefault();
  const review = {
    ...window.codeforcesReview,
    problemId: `${key.contestId}/${key.index}`,
    mistakeType: byId('review-mistake').value,
    complexity: byId('review-complexity').value,
    cause: byId('review-cause').value,
    solution: byId('review-solution').value,
    notes: byId('review-notes').value,
    revisitedAt: [...(window.codeforcesReview?.revisitedAt || []), Date.now()]
  };
  byId('review-status').textContent = '正在保存…';
  vscode.postMessage({ type: 'saveReview', key, review });
});
window.addEventListener('message', event => {
  const message = event.data;
  if (message.type === 'submissionStarted') { byId('submit').disabled = true; byId('submit').textContent = '正在提交…'; }
  if (message.type === 'submissionFinished') { byId('submit').disabled = false; byId('submit').textContent = '提交右侧代码'; }
  if (message.type === 'runStarted') { byId('runSamples').disabled = true; byId('runSamples').textContent = '正在运行…'; byId('runner-panel').hidden = false; }
  if (message.type === 'runResults') { byId('runSamples').disabled = false; byId('runSamples').textContent = '重新运行样例'; renderRunResults(message.results || []); }
  if (message.type === 'translationStopped' || message.type === 'operationStopped') {
    byId('translate').disabled = false; byId('translate').textContent = '重试翻译';
    byId('runSamples').disabled = false; byId('runSamples').textContent = '运行本地样例';
    byId('submit').disabled = false; byId('submit').textContent = '提交右侧代码';
    byId('review-status').textContent = '保存失败，请重试';
  }
  if (message.type === 'reviewSaved') { window.codeforcesReview = message.review; fillReview(message.review); byId('review-status').textContent = '已保存'; }
  if (message.type === 'showReview') { byId('review-panel').hidden = false; byId('review-panel').scrollIntoView({ behavior: 'smooth' }); }
  if (message.type === 'sampleCopied') settleCopy(message.requestId, true);
  if (message.type === 'sampleCopyFailed') settleCopy(message.requestId, false);
});
