import test from 'node:test';
import assert from 'node:assert/strict';
import { translateStatementHtml } from '../src/services/statementTranslation';

test('HTML 引擎按完整段落翻译并保护公式、强调标签和样例', async () => {
  const sources: string[] = [];
  const result = await translateStatementHtml(`
    <p>You are given <span class="tex-span">n</span> integers.</p>
    <div class="sample-tests"><pre>1 2</pre></div>
    <p>Make the array <strong>non-decreasing</strong>.</p>`, 'zh-CN', {
    supportsHtml: true,
    translateBatch: async (texts, target, html) => {
      assert.equal(target, 'zh-CN');
      assert.equal(html, true);
      sources.push(...texts);
      return [
        '给定 <span class="tex-span" translate="no">n</span> 个整数。',
        '使数组<strong>非递减</strong>。'
      ];
    }
  });
  assert.equal(sources.length, 2);
  assert.match(sources[0]!, /translate="no"/);
  assert.match(sources[0]!, /notranslate/);
  assert.match(sources[0]!, /You are given <span/);
  assert.match(result.html, /给定 <span class="tex-span">n<\/span> 个整数/);
  assert.match(result.html, /<strong>非递减<\/strong>/);
  assert.match(result.html, /<div class="sample-tests"><pre>1 2<\/pre><\/div>/);
  assert.equal(result.translatedUnits, 2);
});

test('纯文本引擎保留旧文本节点回退方式，不翻译代码', async () => {
  const result = await translateStatementHtml('<p>Given an array.</p><pre>print(array)</pre>', 'zh-CN', {
    supportsHtml: false,
    translateBatch: async (texts, target, html) => {
      assert.deepEqual(texts, ['Given an array.']);
      assert.equal(target, 'zh-CN');
      assert.equal(html, false);
      return ['给定一个数组。'];
    }
  });
  assert.match(result.html, /给定一个数组。/);
  assert.match(result.html, /<pre>print\(array\)<\/pre>/);
});

test('翻译响应中的脚本和事件属性会被清理', async () => {
  const result = await translateStatementHtml('<p>Hello.</p>', 'zh-CN', {
    supportsHtml: true,
    translateBatch: async () => ['你好。<img src="https://example.com/a.png" onerror="alert(1)"><script>alert(2)</script>']
  });
  assert.doesNotMatch(result.html, /script|onerror|alert/);
  assert.match(result.html, /<img src="https:\/\/example.com\/a.png"\s*\/>/);
});

test('没有可翻译文本时给出明确错误', async () => {
  await assert.rejects(() => translateStatementHtml('<pre>1 2 3</pre>', 'zh-CN', {
    supportsHtml: false,
    translateBatch: async texts => texts
  }), /没有可翻译的文本/);
});

test('原始公式在翻译前转换并受到保护', async () => {
  const sources: string[] = [];
  const result = await translateStatementHtml('<p>Given $$$n$$$ cards with values $$$2, 3, 4, \\ldots, n + 1$$$.</p>', 'zh-CN', {
    supportsHtml: false,
    translateBatch: async texts => {
      sources.push(...texts);
      return texts.map(text => text.replace('Given', '给定').replace('cards with values', '张牌，点数为').replace('.', '。'));
    }
  });
  assert.deepEqual(sources, ['Given ', ' cards with values ']);
  assert.match(result.html, /给定 <span class="tex-span">n<\/span> 张牌，点数为 <span class="tex-span">2, 3, 4, …, n \+ 1<\/span>/);
  assert.doesNotMatch(result.html, /\$\$\$|\\ldots/);
});

test('旧缓存中的 MathJax 副本不会进入翻译请求', async () => {
  const sources: string[] = [];
  const result = await translateStatementHtml('<p>There are <span class="MathJax_Preview">n</span><span class="MathJax"><span class="mi">n</span><span class="MJX_Assistive_MathML"><math><mi>n</mi></math></span></span> bosses.</p>', 'zh-CN', {
    supportsHtml: true,
    translateBatch: async texts => {
      sources.push(...texts);
      return texts.map(text => text.replace('There are', '共有').replace('bosses', '个怪物'));
    }
  });
  assert.equal(sources.length, 1);
  assert.doesNotMatch(sources[0]!, /MathJax_Preview|MJX_Assistive_MathML/);
  assert.doesNotMatch(result.html, /MathJax_Preview|MJX_Assistive_MathML/);
  assert.equal((result.html.match(/>n</g) ?? []).length, 1);
  assert.match(result.html, /共有/);
});
