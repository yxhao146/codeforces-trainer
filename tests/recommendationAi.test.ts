import test from 'node:test';
import assert from 'node:assert/strict';
import {
  enhanceRecommendationsWithDeepSeek,
  parseAiRecommendations
} from '../src/services/recommendationAi';
import { AbilityProfile, Recommendation } from '../src/types';

const candidates: Recommendation[] = [
  { problem: { contestId: 100, index: 'A', name: 'Binary Bounds', rating: 1200, tags: ['binary search'] }, weakTags: ['binary search'], reason: '基础理由 A' },
  { problem: { contestId: 101, index: 'B', name: 'Prefix Practice', rating: 1300, tags: ['prefix sums'] }, weakTags: ['prefix sums'], reason: '基础理由 B' },
  { problem: { contestId: 102, index: 'C', name: 'Graph Walk', rating: 1400, tags: ['graphs'] }, weakTags: ['graphs'], reason: '基础理由 C' }
];

const profile: AbilityProfile = {
  version: 3,
  handle: 'private-handle',
  generatedAt: 1,
  rating: 1150,
  problemCount: 2,
  stats: [{
    tag: 'binary search', rating: 950, accepted: 1, attempted: 2, wrong: 3,
    effectiveProblems: 2, lastChange: -20, weight: 1, contribution: 950, confidence: 0.25
  }],
  recentEvents: []
};

const input = (fetchImpl: typeof fetch) => ({
  apiKey: 'test-secret-key',
  model: 'deepseek-flash',
  userAgent: 'test-agent',
  rating: 1200,
  goal: '巩固二分边界，由易到难',
  profile,
  candidates,
  count: 2,
  fetchImpl
});

const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' }
});

const successBody = {
  choices: [{
    finish_reason: 'stop',
    message: { content: JSON.stringify({ recommendations: [
      { id: '101/B', reason: '先用前缀和巩固区间处理。' },
      { id: '100/A', reason: '再集中修正二分边界。' }
    ] }) }
  }]
};

test('AI 荐题按合法题号重排并保留原题目与薄弱标签', () => {
  const result = parseAiRecommendations(successBody.choices[0]!.message.content, candidates, 2);
  assert.deepEqual(result.map(item => item.problem.contestId), [101, 100]);
  assert.equal(result[0]?.reason, '先用前缀和巩固区间处理。');
  assert.deepEqual(result[1]?.weakTags, ['binary search']);
  assert.equal(result[1]?.problem.name, 'Binary Bounds');
});

test('AI 荐题拒绝候选范围之外的题号', () => {
  const content = JSON.stringify({ recommendations: [
    { id: '100/A', reason: '合法题' },
    { id: '999/Z', reason: '虚构题' }
  ] });
  assert.throws(() => parseAiRecommendations(content, candidates, 2), /候选范围之外/);
});

test('AI 荐题拒绝重复、缺失和数量不一致', () => {
  const duplicate = JSON.stringify({ recommendations: [
    { id: '100/A', reason: '第一题' },
    { id: '100/A', reason: '重复题' }
  ] });
  assert.throws(() => parseAiRecommendations(duplicate, candidates, 2), /重复题号/);
  const missing = JSON.stringify({ recommendations: [{ id: '100/A', reason: '只有一题' }] });
  assert.throws(() => parseAiRecommendations(missing, candidates, 2), /数量不正确/);
});

test('AI 荐题拒绝无效 JSON、空理由和过长理由', () => {
  assert.throws(() => parseAiRecommendations('not json', candidates, 2), /JSON/);
  const emptyReason = JSON.stringify({ recommendations: [
    { id: '100/A', reason: '' },
    { id: '101/B', reason: '正常' }
  ] });
  assert.throws(() => parseAiRecommendations(emptyReason, candidates, 2), /有效推荐理由/);
  const longReason = JSON.stringify({ recommendations: [
    { id: '100/A', reason: '长'.repeat(301) },
    { id: '101/B', reason: '正常' }
  ] });
  assert.throws(() => parseAiRecommendations(longReason, candidates, 2), /长度限制/);
});

test('DeepSeek 请求复用模型与密钥且只发送必要摘要', async () => {
  let capturedBody: any;
  let capturedHeaders: any;
  const fetchImpl = (async (_url: any, init: any) => {
    capturedBody = JSON.parse(init.body);
    capturedHeaders = init.headers;
    return jsonResponse(successBody);
  }) as typeof fetch;
  const result = await enhanceRecommendationsWithDeepSeek(input(fetchImpl));
  assert.equal(result.length, 2);
  assert.equal(capturedBody.model, 'deepseek-flash');
  assert.equal(capturedBody.response_format.type, 'json_object');
  assert.equal(capturedBody.thinking.type, 'disabled');
  assert.equal(capturedHeaders.Authorization, 'Bearer test-secret-key');
  const payload = capturedBody.messages[1].content;
  assert.match(payload, /巩固二分边界/);
  assert.match(payload, /101\/B/);
  assert.doesNotMatch(payload, /private-handle|test-secret-key|Cookie|sourceCode/);
});

test('DeepSeek HTTP 错误保留诊断且脱敏密钥', async () => {
  const fetchImpl = (async () => jsonResponse({ error: { message: 'bad key test-secret-key in request' } }, 400)) as typeof fetch;
  await assert.rejects(
    enhanceRecommendationsWithDeepSeek(input(fetchImpl)),
    (error: Error) => {
      assert.match(error.message, /HTTP 400/);
      assert.match(error.message, /\[已隐藏\]/);
      assert.doesNotMatch(error.message, /test-secret-key/);
      return true;
    }
  );
});

test('DeepSeek 截断响应和缺失内容会被拒绝', async () => {
  const truncated = (async () => jsonResponse({ choices: [{ finish_reason: 'length', message: { content: '{}' } }] })) as typeof fetch;
  await assert.rejects(enhanceRecommendationsWithDeepSeek(input(truncated)), /截断/);
  const missing = (async () => jsonResponse({ choices: [{ finish_reason: 'stop', message: {} }] })) as typeof fetch;
  await assert.rejects(enhanceRecommendationsWithDeepSeek(input(missing)), /有效荐题内容/);
});

test('未配置密钥时明确失败，由命令层回退基础算法', async () => {
  const fetchImpl = (async () => { throw new Error('不应发送请求'); }) as typeof fetch;
  await assert.rejects(enhanceRecommendationsWithDeepSeek({ ...input(fetchImpl), apiKey: '' }), /未设置 DeepSeek API Key/);
});
