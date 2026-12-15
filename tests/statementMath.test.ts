import test from 'node:test';
import assert from 'node:assert/strict';
import * as cheerio from 'cheerio';
import { normalizeMathJax } from '../src/services/statementMath';

function normalize(html: string): string {
  const $ = cheerio.load(`<div id="root">${html}</div>`);
  const root = $('#root');
  normalizeMathJax(root, $);
  return root.html() ?? '';
}

test('原始 Codeforces 公式转换为可离线显示的 HTML', () => {
  const $ = cheerio.load(normalize(`<div>
    <p>There are $$$n$$$ cards with values $$$2, 3, 4, \\ldots, n + 1$$$.</p>
    <p>$$$1 \\le t \\le 10^4$$$ and $$$2 \\le n \\le 2 \\cdot 10^5$$$.</p>
    <p>$$$a_{i + 1} + x^{2} + \\frac{1}{n} + \\sqrt{n}$$$</p>
  </div>`));
  assert.equal($('.tex-span').length, 5);
  assert.equal($('.tex-span').eq(1).html(), '2, 3, 4, …, n + 1');
  assert.equal($('.tex-span').eq(2).html(), '1 ≤ t ≤ 10<sup>4</sup>');
  assert.equal($('.tex-span').eq(3).html(), '2 ≤ n ≤ 2 · 10<sup>5</sup>');
  assert.equal($('.tex-span').eq(4).html(), 'a<sub>i + 1</sub> + x<sup>2</sup> + (1)/(n) + √(n)');
  assert.doesNotMatch($('body').text(), /\$\$\$|\\(?:ldots|le|cdot|frac|sqrt)/);
});

test('原始公式清理跳过代码和样例且重复执行结果不变', () => {
  const once = normalize('<p>$$$n$$$</p><pre>$$$x$$$</pre><code>$$$y$$$</code><div class="sample-tests"><p>$$$z$$$</p></div>');
  const $ = cheerio.load(once);
  assert.equal($('.tex-span').length, 1);
  assert.equal($('pre').text(), '$$$x$$$');
  assert.equal($('code').text(), '$$$y$$$');
  assert.equal($('.sample-tests').text(), '$$$z$$$');
  assert.equal(normalize(once), once);
});

test('公式文本中的 HTML 特殊字符不会破坏题面结构', () => {
  const $ = cheerio.load(normalize('<p>$$$x < y & z$$$</p>'));
  assert.equal($('.tex-span').html(), 'x &lt; y &amp; z');
  assert.equal($('.tex-span').text(), 'x < y & z');
});

test('比较符号和颜色命令转换为可离线显示的公式', () => {
  const $ = cheerio.load(normalize('<p>$$$i_1 \\lt i_2 \\lt \\ldots \\lt i_m$$$</p><p>$$$p = [1, {\\color{red}{6}}, 3]$$$</p>'));
  assert.equal($('.tex-span').eq(0).html(), 'i<sub>1</sub> &lt; i<sub>2</sub> &lt; … &lt; i<sub>m</sub>');
  assert.equal($('.tex-color-red').text(), '6');
  assert.equal($('.tex-span').eq(1).text(), 'p = [1, 6, 3]');
  assert.doesNotMatch($('body').text(), /\\lt|\\color|\{\s*6\s*\}/);
});

test('旧缓存公式清理命令时保留下标并可重复执行', () => {
  const cached = '<p><span class="tex-span">i<sub>1</sub> \\lt i<sub>2</sub></span> <span class="tex-span">p = [1, {\\color{red}{6}}, 3]</span></p>';
  const once = normalize(cached);
  const $ = cheerio.load(once);
  assert.equal($('.tex-span').eq(0).html(), 'i<sub>1</sub> &lt; i<sub>2</sub>');
  assert.equal($('.tex-color-red').text(), '6');
  assert.doesNotMatch($('body').text(), /\\lt|\\color/);
  assert.equal(normalize(once), once);
});

test('2293B 的上下标、XOR 和转义方括号完整保留', () => {
  const $ = cheerio.load(normalize('<p>$$$[a_1, a_2, \\ldots, a_m]$$$</p><p>$$$1 \\le a_i \\le 2^{61}-1$$$</p><p>$$$a_{i+1} \\ne a_i$$$</p><p>$$$a_1 \\oplus a_2 \\oplus \\ldots \\oplus a_m = 2^n$$$</p><p>$$$\\[2\\]$$$</p>'));
  assert.equal($('.tex-span').eq(0).html(), '[a<sub>1</sub>, a<sub>2</sub>, …, a<sub>m</sub>]');
  assert.equal($('.tex-span').eq(1).html(), '1 ≤ a<sub>i</sub> ≤ 2<sup>61</sup>-1');
  assert.equal($('.tex-span').eq(2).html(), 'a<sub>i+1</sub> ≠ a<sub>i</sub>');
  assert.equal($('.tex-span').eq(3).html(), 'a<sub>1</sub> ⊕ a<sub>2</sub> ⊕ … ⊕ a<sub>m</sub> = 2<sup>n</sup>');
  assert.equal($('.tex-span').eq(4).html(), '[2]');
});
