import test from 'node:test';
import assert from 'node:assert/strict';
import { generateRecommendations } from '../src/services/recommendationService';
import { mergeSubmissionIndex, solvedProblemIds } from '../src/services/submissionIndex';
import { enhanceRecommendationsWithDeepSeek } from '../src/services/recommendationAi';
import { AbilityProfile, Problem } from '../src/types';
const problem = (id: number, rating = 1200): Problem => ({ contestId: id, index: 'A', name: `P${id}`, rating, tags: ['dp'] });
test('老 AC 超出最近提交窗口后仍被完整索引排除', () => {
  const oldIndex = mergeSubmissionIndex('u', [{ id: 1, creationTimeSeconds: 1, verdict: 'OK', problem: problem(1) }]);
  const result = generateRecommendations('u', 1200, [problem(1), problem(2)], [], undefined, { solvedIds: solvedProblemIds(oldIndex) });
  assert.deepEqual(result.items.map(item => item.problem.contestId), [2]);
});
test('AI 收到最新五题且只包含复盘类型，不泄露私密笔记', async () => {
  const profile: AbilityProfile = {
    version: 4, handle: 'u', generatedAt: 1, rating: 1200, problemCount: 12, stats: [],
    recentEvents: Array.from({ length: 12 }, (_, index) => ({ problem: problem(12 - index), accepted: true, wrong: 0, eventTime: 12 - index, changes: [] }))
  };
  const candidates = Array.from({ length: 5 }, (_, index) => ({ problem: problem(index + 20), weakTags: ['dp'], reason: 'base' }));
  let request = '';
  await enhanceRecommendationsWithDeepSeek({
    apiKey: 'test-secret-key', model: 'deepseek-flash', userAgent: 'test', rating: 1200, profile, candidates,
    reviews: { '20/A': { problemId: '20/A', updatedAt: 1, mistakeType: 'boundary', cause: 'private-cause', solution: 'private-solution', complexity: '', notes: 'private-notes', revisitedAt: [] } },
    fetchImpl: async (_url, init) => {
      request = String(init?.body);
      const recommendations = candidates.map(item => ({ id: `${item.problem.contestId}/A`, reason: '合法理由' }));
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ recommendations }) }, finish_reason: 'stop' }] }), { status: 200 });
    }
  });
  const envelope = JSON.parse(request);
  const body = JSON.parse(envelope.messages[1].content);
  assert.deepEqual(body.recentEvents.map((event: { id: string }) => event.id), ['12/A', '11/A', '10/A', '9/A', '8/A']);
  assert.equal(body.candidates[0].reviewMistakeType, 'boundary');
  assert.doesNotMatch(request, /private-cause|private-solution|private-notes/);
});
