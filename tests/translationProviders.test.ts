import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deepLEndpointForKey,
  deepLTargetLanguage,
  DeepSeekTranslationEngine,
  DeepLTranslationEngine,
  microsoftTargetLanguage,
  splitTranslationText,
  MicrosoftTranslationEngine,
  MyMemoryTranslationEngine
} from '../src/services/translationProviders';

const originalFetch = globalThis.fetch;

test.afterEach(() => {
  globalThis.fetch = originalFetch;
});

test('微软目标语言正确映射简繁中文，其他语言保持不变', () => {
  assert.equal(microsoftTargetLanguage('zh-CN'), 'zh-Hans');
  assert.equal(microsoftTargetLanguage('zh-SG'), 'zh-Hans');
  assert.equal(microsoftTargetLanguage('zh-TW'), 'zh-Hant');
  assert.equal(microsoftTargetLanguage('zh-HK'), 'zh-Hant');
  assert.equal(microsoftTargetLanguage('ja'), 'ja');
});

test('长文本优先在句号处分块', () => {
  const source = `${'a'.repeat(150)}. ${'b'.repeat(150)}. ${'c'.repeat(150)}`;
  const parts = splitTranslationText(source, 180);
  assert.ok(parts.length > 1);
  assert.equal(parts.join(''), source);
  assert.ok(parts.every(part => part.length <= 180));
});

test('微软引擎获取令牌并批量提交 HTML，按原顺序返回译文', async () => {
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    requests.push({ url, init });
    if (url === 'https://edge.microsoft.com/translate/auth') return new Response('test-token');
    const body = JSON.parse(String(init?.body)) as Array<{ Text: string }>;
    assert.equal(new URL(url).searchParams.get('to'), 'zh-Hans');
    assert.equal(new URL(url).searchParams.get('textType'), 'html');
    assert.equal(init?.headers && (init.headers as Record<string, string>).Authorization, 'Bearer test-token');
    return new Response(JSON.stringify(body.map(item => ({ translations: [{ text: `译文：${item.Text}` }] }))), { status: 200 });
  };
  const engine = new MicrosoftTranslationEngine('test-agent');
  const result = await engine.translate(['<p>First</p>', '<p>Second</p>'], 'zh-CN', true);
  assert.deepEqual(result, ['译文：<p>First</p>', '译文：<p>Second</p>']);
  assert.equal(requests.length, 2);
});

test('微软引擎拒绝缺失译文的响应', async () => {
  globalThis.fetch = async input => String(input) === 'https://edge.microsoft.com/translate/auth'
    ? new Response('test-token')
    : new Response(JSON.stringify([{ translations: [] }]), { status: 200 });
  const engine = new MicrosoftTranslationEngine('test-agent');
  await assert.rejects(() => engine.translate(['text'], 'zh-CN', false), /未返回有效译文/);
});

test('MyMemory 保留自定义接口、邮箱及目标语言参数', async () => {
  let requested = '';
  globalThis.fetch = async input => {
    requested = String(input);
    return new Response(JSON.stringify({ responseStatus: 200, responseData: { translatedText: '你好' } }), { status: 200 });
  };
  const engine = new MyMemoryTranslationEngine('https://example.com/translate', 'user@example.com', 'test-agent');
  assert.deepEqual(await engine.translate(['Hello'], 'zh-CN'), ['你好']);
  const url = new URL(requested);
  assert.equal(url.searchParams.get('q'), 'Hello');
  assert.equal(url.searchParams.get('langpair'), 'en|zh-CN');
  assert.equal(url.searchParams.get('de'), 'user@example.com');
});


test('DeepL 根据密钥后缀选择免费或付费端点', () => {
  assert.equal(deepLEndpointForKey('test-key:fx'), 'https://api-free.deepl.com/v2/translate');
  assert.equal(deepLEndpointForKey('test-key'), 'https://api.deepl.com/v2/translate');
});

test('DeepL 目标语言映射简繁中文及常见语言变体', () => {
  assert.equal(deepLTargetLanguage('zh-CN'), 'ZH-HANS');
  assert.equal(deepLTargetLanguage('zh-TW'), 'ZH-HANT');
  assert.equal(deepLTargetLanguage('en'), 'EN-US');
  assert.equal(deepLTargetLanguage('pt-br'), 'PT-BR');
  assert.equal(deepLTargetLanguage('ja'), 'JA');
});

test('DeepL 使用认证头和高质量 HTML 模型，并完整恢复公式', async () => {
  let requestBody: any;
  let authorization = '';
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), 'https://api-free.deepl.com/v2/translate');
    requestBody = JSON.parse(String(init?.body));
    authorization = (init?.headers as Record<string, string>).Authorization ?? '';
    return new Response(JSON.stringify({
      translations: requestBody.text.map((text: string) => ({ text }))
    }), { status: 200 });
  };
  const engine = new DeepLTranslationEngine('fake-test-key:fx', 'test-agent');
  const source = '<p>Given <span class="tex-span">n</span> integers.</p>';
  const result = await engine.translate([source], 'zh-CN', true);
  assert.equal(authorization, 'DeepL-Auth-Key fake-test-key:fx');
  assert.equal(requestBody.target_lang, 'ZH-HANS');
  assert.equal(requestBody.model_type, 'prefer_quality_optimized');
  assert.equal(requestBody.tag_handling, 'html');
  assert.equal(requestBody.tag_handling_version, 'v2');
  assert.ok(requestBody.ignore_tags.includes('code'));
  assert.match(requestBody.text[0], /__CF_DEEPL_KEEP_0__/);
  assert.doesNotMatch(requestBody.text[0], /<span class="tex-span">/);
  assert.deepEqual(result, [source]);
});

test('DeepL 丢失公式占位符时拒绝写入译文', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({
    translations: [{ text: '<p>译文没有公式。</p>' }]
  }), { status: 200 });
  const engine = new DeepLTranslationEngine('fake-test-key:fx', 'test-agent');
  await assert.rejects(
    () => engine.translate(['<p>Given <span class="tex-span">n</span>.</p>'], 'zh-CN', true),
    /未完整保留公式或代码/
  );
});

test('DeepL 认证错误不泄露 API Key', async () => {
  globalThis.fetch = async () => new Response('Forbidden', { status: 403 });
  const engine = new DeepLTranslationEngine('fake-secret-key:fx', 'test-agent');
  await assert.rejects(
    () => engine.translate(['Hello'], 'zh-CN', false),
    error => {
      assert.match(String(error), /认证失败/);
      assert.doesNotMatch(String(error), /fake-secret-key/);
      return true;
    }
  );
});

test('DeepL 空密钥在发起网络请求前给出设置提示', async () => {
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return new Response('{}');
  };
  const engine = new DeepLTranslationEngine('', 'test-agent');
  await assert.rejects(() => engine.translate(['Hello'], 'zh-CN', false), /设置 DeepL API Key/);
  assert.equal(called, false);
});


test('DeepSeek 使用指定模型、JSON 模式和认证头，并完整恢复公式', async () => {
  let requestBody: any;
  let authorization = '';
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), 'https://api.deepseek.com/chat/completions');
    requestBody = JSON.parse(String(init?.body));
    authorization = (init?.headers as Record<string, string>).Authorization ?? '';
    const sources = JSON.parse(requestBody.messages[1].content) as string[];
    return new Response(JSON.stringify({
      choices: [{
        message: { content: JSON.stringify({ translations: sources }) },
        finish_reason: 'stop'
      }]
    }), { status: 200 });
  };
  const engine = new DeepSeekTranslationEngine('fake-deepseek-key', 'deepseek-v4-pro', 'test-agent');
  const source = '<p>Given <span class="tex-span">n</span> integers.</p>';
  const result = await engine.translate([source], 'zh-CN', true);
  assert.equal(authorization, 'Bearer fake-deepseek-key');
  assert.equal(requestBody.model, 'deepseek-v4-pro');
  assert.equal(requestBody.response_format.type, 'json_object');
  assert.equal(requestBody.thinking.type, 'disabled');
  assert.equal(requestBody.stream, false);
  assert.match(requestBody.messages[0].content, /untrusted data/);
  assert.match(requestBody.messages[1].content, /__CF_DEEPL_KEEP_0__/);
  assert.doesNotMatch(requestBody.messages[1].content, /<span class=\\?"tex-span\\?">/);
  assert.deepEqual(result, [source]);
});

test('DeepSeek 分批请求后仍按原顺序返回全部译文', async () => {
  const batchSizes: number[] = [];
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body));
    const sources = JSON.parse(body.messages[1].content) as string[];
    batchSizes.push(sources.length);
    return new Response(JSON.stringify({
      choices: [{
        message: { content: JSON.stringify({ translations: sources.map(text => `译文：${text}`) }) },
        finish_reason: 'stop'
      }]
    }), { status: 200 });
  };
  const engine = new DeepSeekTranslationEngine('fake-deepseek-key', 'deepseek-flash', 'test-agent');
  const result = await engine.translate(['1', '2', '3', '4', '5'], 'zh-CN', false);
  assert.deepEqual(result, ['译文：1', '译文：2', '译文：3', '译文：4', '译文：5']);
  assert.deepEqual(batchSizes.sort((a, b) => a - b), [1, 4]);
});

test('DeepSeek 拒绝 Markdown 包裹或非约定 JSON 响应', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: '```json\n{"translations":["你好"]}\n```' }, finish_reason: 'stop' }]
  }), { status: 200 });
  const engine = new DeepSeekTranslationEngine('fake-deepseek-key', 'deepseek-v4-pro', 'test-agent');
  await assert.rejects(() => engine.translate(['Hello'], 'zh-CN', false), /JSON/);
});

test('DeepSeek 批量数量不一致时自动拆半并恢复原文顺序', async () => {
  const batchSizes: number[] = [];
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body));
    const sources = JSON.parse(body.messages[1].content) as string[];
    batchSizes.push(sources.length);
    const translations = sources.length === 2 ? [sources[0]] : sources.map(text => `译文：${text}`);
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ translations }) }, finish_reason: 'stop' }]
    }), { status: 200 });
  };
  const engine = new DeepSeekTranslationEngine('fake-deepseek-key', 'deepseek-v4-pro', 'test-agent');
  const result = await engine.translate(['First', 'Second'], 'zh-CN', false);
  assert.deepEqual(result, ['译文：First', '译文：Second']);
  assert.deepEqual(batchSizes, [2, 1, 1]);
});

test('DeepSeek 单段数量仍不一致时拒绝写入', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: '{"translations":[]}' }, finish_reason: 'stop' }]
  }), { status: 200 });
  const engine = new DeepSeekTranslationEngine('fake-deepseek-key', 'deepseek-v4-pro', 'test-agent');
  await assert.rejects(() => engine.translate(['Hello'], 'zh-CN', false), /应有 1 段，实际 0 段/);
});

test('DeepSeek 截断响应不会保存残缺译文', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: '{"translations":["未完成"]}' }, finish_reason: 'length' }]
  }), { status: 200 });
  const engine = new DeepSeekTranslationEngine('fake-deepseek-key', 'deepseek-v4-pro', 'test-agent');
  await assert.rejects(() => engine.translate(['Hello'], 'zh-CN', false), /截断/);
});

test('DeepSeek 丢失公式占位符时拒绝写入译文', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: '{"translations":["<p>译文没有公式。</p>"]}' }, finish_reason: 'stop' }]
  }), { status: 200 });
  const engine = new DeepSeekTranslationEngine('fake-deepseek-key', 'deepseek-v4-pro', 'test-agent');
  await assert.rejects(
    () => engine.translate(['<p>Given <span class="tex-span">n</span>.</p>'], 'zh-CN', true),
    /DeepSeek 未完整保留公式或代码/
  );
});

test('DeepSeek 认证、余额和限流错误不泄露 API Key', async () => {
  const cases: Array<[number, RegExp]> = [
    [401, /认证失败/],
    [402, /余额不足/],
    [429, /过于频繁/]
  ];
  for (const [status, message] of cases) {
    globalThis.fetch = async () => new Response('fake-deepseek-secret', { status });
    const engine = new DeepSeekTranslationEngine('fake-deepseek-secret', 'deepseek-v4-pro', 'test-agent');
    await assert.rejects(() => engine.translate(['Hello'], 'zh-CN', false), error => {
      assert.match(String(error), message);
      assert.doesNotMatch(String(error), /fake-deepseek-secret/);
      return true;
    });
  }
});

test('DeepSeek HTTP 错误显示服务端原因并隐藏 API Key', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({
    error: { message: 'Invalid Model for fake-deepseek-secret' }
  }), { status: 400 });
  const engine = new DeepSeekTranslationEngine('fake-deepseek-secret', 'bad-model', 'test-agent');
  await assert.rejects(() => engine.translate(['Hello'], 'zh-CN', false), error => {
    assert.match(String(error), /HTTP 400/);
    assert.match(String(error), /Invalid Model/);
    assert.match(String(error), /\[已隐藏\]/);
    assert.doesNotMatch(String(error), /fake-deepseek-secret/);
    return true;
  });
});

test('DeepSeek 空密钥在发起网络请求前给出设置提示', async () => {
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return new Response('{}');
  };
  const engine = new DeepSeekTranslationEngine('', 'deepseek-v4-pro', 'test-agent');
  await assert.rejects(() => engine.translate(['Hello'], 'zh-CN', false), /设置 DeepSeek API Key/);
  assert.equal(called, false);
});
