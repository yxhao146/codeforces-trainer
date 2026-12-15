import test from 'node:test';
import assert from 'node:assert/strict';
import * as cheerio from 'cheerio';
import { formatProblemStatement } from '../src/services/problemFormatter';

const statement = `
<div class="header">
  <div class="title">4A. Watermelon</div>
  <div class="time-limit"><div class="property-title">time limit per test</div>1 second</div>
  <div class="memory-limit"><div class="property-title">memory limit per test</div>256 megabytes</div>
  <div class="input-file"><div class="property-title">input</div>standard input</div>
  <div class="output-file"><div class="property-title">output</div>standard output</div>
</div>
<div><p>One hot summer day Pete and his friend Billy decided to buy a watermelon.</p></div>
<div class="input-specification"><div class="section-title">Input</div><p>The first line contains <span class="tex-span">w</span>.</p></div>
<div class="output-specification"><div class="section-title">Output</div><p>Print YES or NO.</p></div>
<div class="sample-tests">
  <div class="section-title">Examples</div>
  <div class="sample-test">
    <div class="input"><div class="title">Input<span class="copy">Copy</span></div><div class="text"><pre>8\n</pre></div></div>
    <div class="output"><div class="title">Output<span class="copy">Copy</span></div><div class="text"><pre>YES\n</pre></div></div>
  </div>
  <div class="sample-test">
    <div class="input"><div class="title">Input<span class="copy">Copy</span></div><div class="text"><pre>3\n</pre></div></div>
    <div class="output"><div class="title">Output<span class="copy">Copy</span></div><div class="text"><pre>NO\n</pre></div></div>
  </div>
</div>
<div class="note"><div class="section-title">Note</div><p>For example, 2 + 6 = 8.</p></div>`;

test('题面按描述、输入、输出、样例和注释分区', () => {
  const $ = cheerio.load(formatProblemStatement(statement));
  assert.equal($('.statement-description').length, 1);
  assert.equal($('.statement-input').length, 1);
  assert.equal($('.statement-output').length, 1);
  assert.equal($('.statement-samples').length, 1);
  assert.equal($('.statement-note').length, 1);
  assert.match($('.statement-description').text(), /Pete and his friend Billy/);
  assert.match($('.statement-input').text(), /The first line/);
  assert.match($('.statement-output').text(), /Print YES or NO/);
  assert.match($('.statement-note').text(), /2 \+ 6 = 8/);
});

test('原头部去重并提取限制信息', () => {
  const $ = cheerio.load(formatProblemStatement(statement));
  assert.equal($('.header').length, 0);
  assert.doesNotMatch($('body').text(), /4A\. Watermelon/);
  const limits = $('.problem-limit').map((_, node) => $(node).text()).get();
  assert.deepEqual(limits, [
    '时间限制1 second',
    '内存限制256 megabytes',
    '输入方式standard input',
    '输出方式standard output'
  ]);
});

test('多组样例拆为输入输出卡片，Copy 不再是正文', () => {
  const $ = cheerio.load(formatProblemStatement(statement));
  assert.equal($('.sample-case').length, 2);
  assert.equal($('.sample-input').length, 2);
  assert.equal($('.sample-output').length, 2);
  assert.equal($('.sample-copy').length, 4);
  assert.equal($('.copy').length, 0);
  assert.doesNotMatch($('body').text(), /Copy|InputCopy|OutputCopy/);
  assert.equal($('.sample-case').eq(0).find('.sample-input pre').text(), '8\n');
  assert.equal($('.sample-case').eq(0).find('.sample-output pre').text(), 'YES\n');
  assert.equal($('.sample-case').eq(1).find('.sample-input pre').text(), '3\n');
});

test('同一样例容器中的多组输入输出也全部拆分', () => {
  const combined = `<div class="sample-tests"><div class="section-title">Examples</div><div class="sample-test">
    <div class="input"><div class="title">Input<span class="copy">Copy</span></div><pre>1\n</pre></div>
    <div class="output"><div class="title">Output<span class="copy">Copy</span></div><pre>2\n</pre></div>
    <div class="input"><div class="title">Input<span class="copy">Copy</span></div><pre>3\n</pre></div>
    <div class="output"><div class="title">Output<span class="copy">Copy</span></div><pre>4\n</pre></div>
    <div class="input"><div class="title">Input<span class="copy">Copy</span></div><pre>5\n</pre></div>
    <div class="output"><div class="title">Output<span class="copy">Copy</span></div><pre>6\n</pre></div>
  </div></div>`;
  const $ = cheerio.load(formatProblemStatement(combined));
  assert.equal($('.sample-case').length, 3);
  assert.deepEqual($('.sample-input pre').map((_, node) => $(node).text()).get(), ['1\n', '3\n', '5\n']);
  assert.deepEqual($('.sample-output pre').map((_, node) => $(node).text()).get(), ['2\n', '4\n', '6\n']);
  assert.equal($('.sample-copy').length, 6);
  assert.doesNotMatch($('body').text(), /Copy/);
});

test('结构化区域后的未知内容不会丢失', () => {
  const html = `${statement}<div class="custom-extra"><p>Additional interaction rules.</p></div>`;
  const $ = cheerio.load(formatProblemStatement(html));
  assert.equal($('.statement-additional').length, 1);
  assert.match($('.statement-additional').text(), /Additional interaction rules/);
});

test('无语义类的旧缓存保留在描述卡片中', () => {
  const $ = cheerio.load(formatProblemStatement('<p>A legacy cached statement.</p><pre>1 2\n3 4</pre>'));
  assert.equal($('.statement-description').length, 1);
  assert.match($('.statement-description').text(), /A legacy cached statement/);
  assert.equal($('.statement-description pre').text(), '1 2\n3 4');
});

test('空题面显示明确空状态', () => {
  const $ = cheerio.load(formatProblemStatement(''));
  assert.equal($('.empty-statement').length, 1);
});

test('旧缓存中的 Processing 空节点不会导致公式消失或重复', () => {
  const math = (value: string, complete: boolean) => `<span class="MathJax_Preview"><span class="MJXp-math"><span class="MJXp-mi">${value}</span></span></span><span class="MathJax ${complete ? 'MathJax_Processed' : 'MathJax_Processing'}">${complete ? `<span class="math"><span class="mi">${value}</span></span>` : ''}</span>`;
  const cached = `<div><p>There are ${math('n', true)} bosses. The first line contains ${math('n', false)} and ${math('ai', false)}. The sum is ${math('∑n≤2⋅105', false)}.</p></div>`;
  const formatted = formatProblemStatement(cached);
  const $ = cheerio.load(formatted);
  assert.equal($('.statement-description p').text(), 'There are n bosses. The first line contains n and ai. The sum is ∑n≤2⋅105.');
  assert.equal($('.tex-span').length, 4);
  assert.equal($('.MathJax, .MathJax_Preview, .MJX_Assistive_MathML, mjx-assistive-mml').length, 0);
  assert.doesNotMatch($('.statement-description').text(), /nn|aiai/);
  assert.equal(cheerio.load(formatProblemStatement(formatted))('.tex-span').length, 4);
});
