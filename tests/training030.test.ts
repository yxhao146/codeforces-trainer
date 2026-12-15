import test from 'node:test';
import assert from 'node:assert/strict';
import { createTrainingPlan, replaceTrainingItem } from '../src/services/trainingPlan';
import { reviewSummary, upsertReview } from '../src/services/reviewService';
import { advanceVirtualContest, contestAreaForProblem, createLiveContest, createOfficialVirtualContest, createVirtualContest, virtualContestProblems, virtualContestReviewList } from '../src/services/virtualContest';
import { contestPhaseLabel, searchContests } from '../src/services/contestCatalog';
import { Contest } from '../src/types';
import { resolveSourceBinding, saveSourceBinding } from '../src/services/sourceBinding';
import { RecommendationSet } from '../src/types';
const now = new Date('2026-11-29T12:00:00').getTime();
const problem = (id: number) => ({ contestId: id, index: 'A', name: `P${id}`, rating: 1200, tags: ['dp'] });
const recommendation: RecommendationSet = { generatedAt: now, handle: 'u', rating: 1200, items: [{ problem: problem(1), weakTags: ['dp'], reason: 'train' }, { problem: problem(2), weakTags: ['dp'], reason: 'train' }] };
test('七日计划只保留训练日期，单题替换继承原日期且无旧状态', () => {
  const plan = createTrainingPlan(recommendation, now);
  assert.equal(plan.items.length, 2);
  assert.equal(plan.items[0]?.scheduledDate, '2026-11-29');
  assert.equal(plan.items[1]?.scheduledDate, '2026-11-30');
  assert.equal('status' in plan.items[0]!, false);
  const originalDate = plan.items[1]!.scheduledDate;
  const replaced = replaceTrainingItem(plan, '2/A', { problem: problem(3), weakTags: [], reason: 'new' }, now + 1);
  assert.equal(replaced.items[1]?.scheduledDate, originalDate);
  assert.equal(replaced.items[1]?.problem.contestId, 3);
  assert.equal('status' in replaced.items[1]!, false);
  assert.equal('nextReviewAt' in replaced.items[1]!, false);
});
test('复盘摘要只暴露错误类型，不包含私密文字', () => {
  const entries = upsertReview({}, { problemId: '1/A', updatedAt: now, mistakeType: 'boundary', cause: 'private cause', solution: 'secret solution', complexity: 'O(n)', notes: 'do not send', revisitedAt: [] });
  const serialized = JSON.stringify(reviewSummary(entries));
  assert.match(serialized, /boundary/); assert.doesNotMatch(serialized, /private|secret|do not send/);
});
test('源码绑定按题恢复且新绑定不修改旧 URI', () => {
  const bindings = saveSourceBinding({}, { contestId: 1, index: 'A' }, 'file:///main.cpp', '54', now);
  assert.equal(resolveSourceBinding(bindings, { contestId: 1, index: 'A' })?.uri, 'file:///main.cpp');
});
test('虚拟比赛逐题解锁并在结束后保留补题清单', () => {
  let contest = createVirtualContest('u', [problem(1), problem(2)], 120, now);
  assert.deepEqual(contest.unlockedIds, ['1/A']);
  contest = advanceVirtualContest(contest, 'complete', '1/A', now + 1000);
  assert.deepEqual(contest.unlockedIds, ['1/A', '2/A']);
  contest = advanceVirtualContest(contest, 'finish', undefined, now + 2000);
  assert.equal(contest.status, 'finished'); assert.deepEqual(virtualContestReviewList(contest).map(item => item.contestId), [2]);
});
test('单题替换后创建虚拟比赛使用最新计划，旧状态可回退推荐', () => {
  const original = createTrainingPlan(recommendation, now);
  const plan = replaceTrainingItem(original, '1/A', { problem: problem(3), weakTags: [], reason: 'replacement' }, now + 1);
  const selected = virtualContestProblems(plan, recommendation);
  assert.deepEqual(selected.map(item => item.contestId), [3, 2]);
  const contest = createVirtualContest('u', selected, 30, now);
  assert.deepEqual(contest.problems.map(item => item.contestId), [3, 2]);
  assert.deepEqual(contest.unlockedIds, ['3/A']);
  assert.equal(contest.problems.some(item => item.contestId === 1), false);
  assert.deepEqual(virtualContestProblems(undefined, recommendation).map(item => item.contestId), [1, 2]);
  assert.deepEqual(virtualContestProblems({ ...plan, items: [] }, recommendation).map(item => item.contestId), [1, 2]);
  assert.deepEqual(virtualContestProblems(undefined, undefined), []);
});

const contest = (id: number, phase: Contest['phase'], start: number): Contest => ({
  id, name: `Codeforces Round ${id} (Div. ${id % 2 + 1})`, type: 'CF', phase,
  frozen: false, durationSeconds: 7200, startTimeSeconds: start
});

test('比赛目录支持名称、ID 和阶段过滤，进行中优先且未开赛按时间升序', () => {
  const items = [contest(2000, 'FINISHED', 100), contest(2002, 'BEFORE', 300), contest(2001, 'BEFORE', 200), contest(1999, 'CODING', 50)];
  assert.deepEqual(searchContests(items, 'div. 2').map(item => item.id), [1999, 2001]);
  assert.deepEqual(searchContests(items, '2001').map(item => item.id), [2001]);
  assert.deepEqual(searchContests(items, '', 'BEFORE').map(item => item.id), [2001, 2002]);
  assert.equal(searchContests(items, '', 'CODING')[0]?.id, 1999);
  assert.equal(contestPhaseLabel('FINISHED'), '已结束');
});

test('官网虚拟赛和真实比赛整套解锁，只在对应比赛期间使用 contest 通道', () => {
  const finished = contest(2000, 'FINISHED', 100);
  const virtual = createOfficialVirtualContest('u', finished, [problem(2000), { ...problem(2000), index: 'B' }], now);
  assert.equal(virtual.mode, 'virtual');
  assert.deepEqual(virtual.unlockedIds, ['2000/A', '2000/B']);
  assert.equal(virtual.endsAt - virtual.startedAt, 7200_000);
  assert.equal(contestAreaForProblem(virtual, { contestId: 2000, index: 'B' }, now + 1000), 'contest');
  assert.equal(contestAreaForProblem(virtual, { contestId: 2000, index: 'C' }, now + 1000), 'problemset');
  assert.equal(contestAreaForProblem(virtual, { contestId: 2000, index: 'B' }, virtual.endsAt), 'problemset');
  assert.equal(advanceVirtualContest(virtual, 'finish', undefined, now + 1000).status, 'running');

  const live = createLiveContest('u', contest(2001, 'CODING', now / 1000), [problem(2001)], now + 1000);
  assert.equal(live.mode, 'live');
  assert.equal(live.startedAt, now);
  assert.equal(contestAreaForProblem(live, { contestId: 2001, index: 'A' }, now + 1000), 'contest');
  assert.throws(() => createOfficialVirtualContest('u', { ...finished, phase: 'CODING' }, [problem(2000)], now), /只有已结束/);
  assert.throws(() => createLiveContest('u', finished, [problem(2000)], now), /不在比赛阶段/);
});
