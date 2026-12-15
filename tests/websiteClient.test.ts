import test from 'node:test';
import assert from 'node:assert/strict';
import * as cheerio from 'cheerio';
function loadWebsiteClient(): typeof import('../src/api/websiteClient').WebsiteClient {
  const nodeModule = require('node:module') as { _load: (request: string, parent: unknown, main: boolean) => unknown };
  const originalLoad = nodeModule._load;
  nodeModule._load = function(request, parent, main) {
    return request === 'vscode'
      ? { workspace: { getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) } }
      : originalLoad.call(this, request, parent, main);
  };
  try {
    const { WebsiteClient } = require('../src/api/websiteClient') as typeof import('../src/api/websiteClient');
    return WebsiteClient;
  } finally {
    nodeModule._load = originalLoad;
  }
}

const WebsiteClient = loadWebsiteClient();

const preview = (content: string) => `<span class="MathJax_Preview"><span class="MJXp-math">${content}</span></span>`;
const processed = (value: string) => `<span class="MathJax MathJax_Processed"><span class="math"><span class="mi">${value}</span><span class="MJX_Assistive_MathML"><math><mi>${value}</mi></math></span></span></span><script type="math/tex">${value}</script>`;
const processing = () => '<span class="MathJax MathJax_Processing"></span>';

async function extract(t: import('node:test').TestContext, statement: string): Promise<cheerio.CheerioAPI> {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => new Response(`<div class="problem-statement">${statement}</div>`, { status: 200 });
  const html = await new WebsiteClient().getStatement({ contestId: 1418, index: 'C' });
  return cheerio.load(html);
}

test('已完成的 MathJax 渲染与预览只保留一份公式', async t => {
  const math = (value: string) => `${preview(`<span class="MJXp-mi">${value}</span>`)}${processed(value)}`;
  const $ = await extract(t, `<p>There are ${math('n')} bosses, numbered from ${math('1')} to ${math('n')}. The type is ${math('ai')}.</p>`);
  assert.equal($('p').text(), 'There are n bosses, numbered from 1 to n. The type is ai.');
  assert.equal($('.tex-span').length, 4);
  assert.equal($('.MathJax, .MathJax_Preview, .MJX_Assistive_MathML, script').length, 0);
});

test('MathJax Processing 为空时保留全部预览公式', async t => {
  const sub = (base: string, index: string) => `<span class="MJXp-msubsup"><span class="MJXp-mi">${base}</span><span class="MJXp-mi MJXp-script">${index}</span></span>`;
  const power = (base: string, exponent: string) => `<span class="MJXp-msubsup"><span class="MJXp-mn">${base}</span><span class="MJXp-mn MJXp-script">${exponent}</span></span>`;
  const math = (content: string) => `${preview(content)}${processing()}`;
  const constraint = (variable: string) => `<span class="MJXp-mn">1</span><span class="MJXp-mo">≤</span><span class="MJXp-mi">${variable}</span><span class="MJXp-mo">≤</span><span class="MJXp-mn">2</span><span class="MJXp-mo">⋅</span>${power('10', '5')}`;
  const sum = `<span class="MJXp-mo">∑</span><span class="MJXp-mi">n</span><span class="MJXp-mo">≤</span><span class="MJXp-mn">2</span><span class="MJXp-mo">⋅</span>${power('10', '5')}`;
  const $ = await extract(t, `<p>The first line contains one integer ${math('<span class="MJXp-mi">n</span>')} (${math(constraint('n'))}). The second line contains ${math('<span class="MJXp-mi">n</span>')} integers ${math(`${sub('a', '1')}<span class="MJXp-mo">,</span>${sub('a', '2')}<span class="MJXp-mo">,…,</span>${sub('a', 'n')}`)} (${math(`<span class="MJXp-mn">0</span><span class="MJXp-mo">≤</span>${sub('a', 'i')}<span class="MJXp-mo">≤</span><span class="MJXp-mn">1</span>`)}), where ${math(sub('a', 'i'))} is the type.</p><p>The sum of ${math('<span class="MJXp-mi">n</span>')} does not exceed ${math('<span class="MJXp-mn">2</span><span class="MJXp-mo">⋅</span>' + power('10', '5'))} (${math(sum)}).</p>`);

  const text = $('body').text();
  assert.match(text, /integer n \(1≤n≤2⋅105\)/);
  assert.match(text, /integers a1,a2,…,an \(0≤ai≤1\), where ai is the type/);
  assert.match(text, /sum of n does not exceed 2⋅105 \(∑n≤2⋅105\)/);
  assert.equal($('.MathJax, .MathJax_Preview').length, 0);
  assert.ok($('.tex-span').length >= 8);
});

test('MathJax v3 没有预览时保留正式公式并删除辅助 MathML', async t => {
  const $ = await extract(t, '<p>The <mjx-container class="MathJax"><mjx-math><mjx-mi>i</mjx-mi></mjx-math><mjx-assistive-mml><math><mi>i</mi></math></mjx-assistive-mml></mjx-container>-th boss.</p>');
  assert.equal($('p').text(), 'The i-th boss.');
  assert.equal($('mjx-assistive-mml').length, 0);
});

const dynamicSubmitForm = (action = '?adcd1e=dynamic&amp;csrf_token=query-csrf') => `<form class="submit-form" action="${action}"><input name="csrf_token" value="body-csrf"><input name="ftaa" value="ftaa-value"><input name="bfaa" value="bfaa-value"><input name="_tta" value="174"></form>`;

test('HTTP 提交使用真实动态 action 并携带 _tta', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    requests.push({ url, init });
    return new Response(init?.method === 'POST' ? '<table><tr data-submission-id="12345"></tr></table>' : dynamicSubmitForm(), { status: 200 });
  };
  const result = await new WebsiteClient().submit({ contestId: 1272, index: 'D' }, 'int main() {}', '54', 'secret-cookie');
  assert.equal(result.submissionId, 12345);
  assert.equal(requests.length, 2);
  assert.equal(requests[1]?.url, 'https://codeforces.com/problemset/submit?adcd1e=dynamic&csrf_token=query-csrf');
  const body = new URLSearchParams(String(requests[1]?.init?.body));
  assert.equal(body.get('_tta'), '174');
  assert.equal(body.get('csrf_token'), 'body-csrf');
  assert.equal(body.get('submittedProblemCode'), '1272D');
});

test('HTTP 提交拒绝向异常表单地址发送源码', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response(dynamicSubmitForm('https://example.com/collect'), { status: 200 });
  };
  await assert.rejects(new WebsiteClient().submit({ contestId: 1272, index: 'D' }, 'secret source', '54', 'cookie'), /已阻止发送源码/);
  assert.equal(calls, 1);
});

test('HTTP 返回提交表单时明确报告未创建提交记录', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => new Response(dynamicSubmitForm(), { status: 200 });
  await assert.rejects(new WebsiteClient().submit({ contestId: 1272, index: 'D' }, 'int main() {}', '54', 'cookie'), /网站未创建提交记录/);
});

test('真实比赛 HTTP 提交使用 contest 动态入口和题内索引', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input); requests.push({ url, init });
    return new Response(init?.method === 'POST' ? '<table><tr data-submission-id="23456"></tr></table>' : dynamicSubmitForm(), { status: 200 });
  };
  const result = await new WebsiteClient().submit({ contestId: 2001, index: 'C' }, 'int main() {}', '54', 'cookie', 'contest');
  assert.equal(result.submissionId, 23456);
  assert.equal(requests[0]?.url, 'https://codeforces.com/contest/2001/submit?locale=en');
  assert.equal(requests[1]?.url, 'https://codeforces.com/contest/2001/submit?adcd1e=dynamic&csrf_token=query-csrf');
  const body = new URLSearchParams(String(requests[1]?.init?.body));
  assert.equal(body.get('submittedProblemIndex'), 'C');
});

test('比赛题面请求使用 contest 路径', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const urls: string[] = [];
  globalThis.fetch = async input => {
    urls.push(String(input));
    return new Response('<div class="problem-statement"><p>Statement</p></div>', { status: 200 });
  };
  const html = await new WebsiteClient().getStatement({ contestId: 2001, index: 'A' }, 'cookie', 'contest');
  assert.match(html, /Statement/);
  assert.equal(urls[0], 'https://codeforces.com/contest/2001/problem/A?locale=en');
});

test('MathJax 预览被压平时优先用原始 TeX 恢复公式结构', async t => {
  const math = (tex: string, flattened: string) => `${preview(`<span class="MJXp-math">${flattened}</span>`)}<span class="MathJax MathJax_Processed"><span class="math">rendered</span></span><script type="math/tex">${tex}</script>`;
  const $ = await extract(t, `<div><p>${math('[a_1, a_2, \\ldots, a_m]', '[a1,a2,…,am]')}</p><ul><li>${math('1 \\le a_i \\le 2^{61}-1', '1≤ai≤261−1')}</li><li>${math('a_{i+1} \\ne a_i', 'ai+1≠ai')}</li><li>${math('a_1 \\oplus a_2 \\oplus \\ldots \\oplus a_m = 2^n', 'a1⊕a2⊕…⊕am=2n')}</li></ul><p>${math('\\[2\\]', '[2]')}</p></div>`);

  assert.equal($('.tex-span').eq(0).html(), '[a<sub>1</sub>, a<sub>2</sub>, …, a<sub>m</sub>]');
  assert.equal($('.tex-span').eq(1).html(), '1 ≤ a<sub>i</sub> ≤ 2<sup>61</sup>-1');
  assert.equal($('.tex-span').eq(2).html(), 'a<sub>i+1</sub> ≠ a<sub>i</sub>');
  assert.equal($('.tex-span').eq(3).html(), 'a<sub>1</sub> ⊕ a<sub>2</sub> ⊕ … ⊕ a<sub>m</sub> = 2<sup>n</sup>');
  assert.equal($('.tex-span').eq(4).html(), '[2]');
  assert.equal($('.MathJax, .MathJax_Preview, .MJX_Assistive_MathML, script').length, 0);
});

test('真实 MathJax 没有 TeX 脚本时使用辅助 MathML 恢复上下标', async t => {
  const math = (flattened: string, mathml: string) => `${preview(`<span class="MJXp-math">${flattened}</span>`)}<span class="MathJax MathJax_Processed"><span class="math">rendered</span><span class="MJX_Assistive_MathML"><math>${mathml}</math></span></span>`;
  const sequence = '<mrow><mo>[</mo><msub><mi>a</mi><mn>1</mn></msub><mo>,</mo><msub><mi>a</mi><mn>2</mn></msub><mo>,</mo><mo>…</mo><mo>,</mo><msub><mi>a</mi><mi>m</mi></msub><mo>]</mo></mrow>';
  const constraint = '<mrow><mn>1</mn><mo>≤</mo><msub><mi>a</mi><mi>i</mi></msub><mo>≤</mo><msup><mn>2</mn><mrow><mn>61</mn></mrow></msup><mo>−</mo><mn>1</mn></mrow>';
  const next = '<mrow><msub><mi>a</mi><mrow><mi>i</mi><mo>+</mo><mn>1</mn></mrow></msub><mo>≠</mo><msub><mi>a</mi><mi>i</mi></msub></mrow>';
  const xor = '<mrow><msub><mi>a</mi><mn>1</mn></msub><mo>⊕</mo><msub><mi>a</mi><mn>2</mn></msub><mo>⊕</mo><mo>…</mo><mo>⊕</mo><msub><mi>a</mi><mi>m</mi></msub><mo>=</mo><msup><mn>2</mn><mi>n</mi></msup></mrow>';
  const $ = await extract(t, `<div><p>${math('[a1,a2,…,am]', sequence)}</p><ul><li>${math('1≤ai≤261−1', constraint)}</li><li>${math('ai+1≠ai', next)}</li><li>${math('a1⊕a2⊕…⊕am=2n', xor)}</li></ul></div>`);

  assert.equal($('.tex-span').eq(0).html(), '[a<sub>1</sub>,a<sub>2</sub>,…,a<sub>m</sub>]');
  assert.equal($('.tex-span').eq(1).html(), '1≤a<sub>i</sub>≤2<sup>61</sup>−1');
  assert.equal($('.tex-span').eq(2).html(), 'a<sub>i+1</sub>≠a<sub>i</sub>');
  assert.equal($('.tex-span').eq(3).html(), 'a<sub>1</sub>⊕a<sub>2</sub>⊕…⊕a<sub>m</sub>=2<sup>n</sup>');
  assert.equal($('.MathJax, .MathJax_Preview, .MJX_Assistive_MathML, script').length, 0);
});
