import * as cheerio from 'cheerio';
import { normalizeMathJax } from './statementMath';

const escape = (value: string): string => value.replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]!);

const inlineText = (value: string): string => value.replace(/\s+/g, ' ').trim();

const card = (kind: string, title: string, content: string): string => `
<section class="statement-card statement-${kind}">
  <div class="statement-card-heading"><span class="section-marker" aria-hidden="true"></span><h2>${title}</h2></div>
  <div class="statement-card-content">${content}</div>
</section>`;

/**
 * Adds semantic presentation containers without changing the cached statement.
 * The input is already sanitized by WebsiteClient; all added labels are fixed.
 */
export function formatProblemStatement(html: string): string {
  const $ = cheerio.load(`<div id="formatter-root">${html}</div>`);
  const root = $('#formatter-root');
  normalizeMathJax(root, $);
  root.find('.copy').remove();

  const limits: string[] = [];
  const header = root.children('.header').first();
  const limitFields = [
    ['time-limit', '时间限制'],
    ['memory-limit', '内存限制'],
    ['input-file', '输入方式'],
    ['output-file', '输出方式']
  ] as const;
  for (const [className, label] of limitFields) {
    const field = header.find(`.${className}`).first();
    if (!field.length) continue;
    const valueNode = field.clone();
    valueNode.find('.property-title').remove();
    const value = inlineText(valueNode.text()) || inlineText(field.text());
    if (value) limits.push(`<span class="problem-limit"><span class="problem-limit-label">${label}</span><strong>${escape(value)}</strong></span>`);
  }
  header.remove();

  const description: string[] = [];
  const sections: string[] = [];
  let structuredStarted = false;

  const renderSampleBlock = (block: any, kind: 'input' | 'output', sampleNumber: number): string => {
    const title = kind === 'input' ? '输入' : '输出';
    const pre = block.find('pre').first();
    let content: string;
    if (pre.length) {
      content = `<pre class="sample-pre">${pre.html() ?? ''}</pre>`;
    } else {
      const fallback = block.clone();
      fallback.find('.title, .copy').remove();
      content = `<pre class="sample-pre">${escape(fallback.text())}</pre>`;
    }
    return `<section class="sample-block sample-${kind}">
  <div class="sample-block-heading"><h4>${title}</h4><button class="sample-copy" type="button" aria-label="复制第 ${sampleNumber} 组样例${title}">复制</button></div>
  ${content}
</section>`;
  };

  const renderSamples = (element: any): string => {
    const tests = element.find('.sample-test');
    if (!tests.length) {
      const fallback = element.clone();
      fallback.find('.section-title').first().remove();
      return card('samples', '样例', fallback.html() ?? '');
    }
    const cases: string[] = [];
    tests.each((_: number, node: any) => {
      const test = $(node);
      const inputs = test.children('.input');
      const outputs = test.children('.output');
      const pairCount = Math.max(inputs.length, outputs.length);
      for (let pairIndex = 0; pairIndex < pairCount; pairIndex++) {
        const input = inputs.eq(pairIndex);
        const output = outputs.eq(pairIndex);
        const sampleNumber = cases.length + 1;
        const blocks: string[] = [];
        if (input.length) blocks.push(renderSampleBlock(input, 'input', sampleNumber));
        if (output.length) blocks.push(renderSampleBlock(output, 'output', sampleNumber));
        cases.push(`<article class="sample-case"><div class="sample-case-heading"><span>样例</span><strong>${sampleNumber}</strong></div><div class="sample-grid">${blocks.join('')}</div></article>`);
      }
    });
    return card('samples', '样例', `<div class="sample-list">${cases.join('')}</div>`);
  };

  root.contents().each((_: number, node: any) => {
    const element = $(node);
    const serialized = $.html(node);
    if (!serialized.trim()) return;

    const sectionKinds = [
      ['input-specification', 'input', '输入'],
      ['output-specification', 'output', '输出'],
      ['note', 'note', '注释']
    ] as const;
    const matched = sectionKinds.find(([className]) => element.hasClass(className));
    if (matched) {
      structuredStarted = true;
      const content = element.clone();
      content.find('.section-title').first().remove();
      sections.push(card(matched[1], matched[2], content.html() ?? ''));
      return;
    }
    if (element.hasClass('sample-tests')) {
      structuredStarted = true;
      sections.push(renderSamples(element));
      return;
    }
    if (!structuredStarted) {
      description.push(serialized);
      return;
    }
    sections.push(card('additional', '补充说明', serialized));
  });

  const cards: string[] = [];
  const descriptionHtml = description.join('');
  if (descriptionHtml.trim()) cards.push(card('description', '题目描述', descriptionHtml));
  cards.push(...sections);
  const limitsHtml = limits.length ? `<div class="problem-limits">${limits.join('')}</div>` : '';
  const content = cards.length ? cards.join('') : '<p class="empty-statement">题面内容为空。</p>';
  return `${limitsHtml}<div class="statement-flow">${content}</div>`;
}
