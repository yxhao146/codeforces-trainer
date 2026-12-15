import test from 'node:test';
import assert from 'node:assert/strict';
import { officialContestStartIsDue, officialProblemStatuses, registeredOfficialContests } from '../src/services/officialContests';
import type { Contest, ContestRegistration, SubmissionIndex } from '../src/types';

const contest = (id: number, phase: Contest['phase'], start: number): Contest => ({
  id, name: `Contest ${id}`, type: 'CF', phase, frozen: false, durationSeconds: 7200, startTimeSeconds: start
});
const registration = (contestId: number, rated?: boolean, handle = 'user', verified = true): ContestRegistration => ({
  contestId, handle, mode: 'regular', registeredAt: 1, rated, verified
});

function loadMainPanel(): typeof import('../src/views/mainPanel').MainPanel {
  const nodeModule = require('node:module') as { _load: (request: string, parent: unknown, main: boolean) => unknown };
  const originalLoad = nodeModule._load;
  nodeModule._load = function(request, parent, main) {
    return request === 'vscode'
      ? { workspace: { getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) } }
      : originalLoad.call(this, request, parent, main);
  };
  try { return require('../src/views/mainPanel').MainPanel as typeof import('../src/views/mainPanel').MainPanel; }
  finally { nodeModule._load = originalLoad; }
}

test('正式比赛按进行中、未开赛、已结束排序并保留打星类型', () => {
  const contests = [contest(1, 'FINISHED', 100), contest(2, 'BEFORE', 300), contest(3, 'CODING', 200), contest(4, 'FINISHED', 400), contest(5, 'BEFORE', 250)];
  const result = registeredOfficialContests(contests, [registration(1, true), registration(2, false), registration(3), registration(4, true)], 'user');
  assert.deepEqual(result.map(item => item.contest.id), [3, 2, 4, 1]);
  assert.deepEqual(result.map(item => item.rated), [undefined, false, true, true]);
});

test('只显示当前 Handle 的有效正式报名且限制数量', () => {
  const contests = Array.from({ length: 8 }, (_, index) => contest(index + 1, 'FINISHED', 800 - index));
  const registrations = contests.map(item => registration(item.id));
  registrations.push(registration(9, false, 'other'), registration(10, false, 'user', false));
  const result = registeredOfficialContests(contests, registrations, 'user', 3);
  assert.deepEqual(result.map(item => item.contest.id), [1, 2, 3]);
  assert.deepEqual(registeredOfficialContests(contests, registrations, ''), []);
});

test('正式题目 AC 覆盖失败记录，未 AC 的失败提交标红且评测中不标记', () => {
  const problem = (index: string) => ({ contestId: 2295, index, name: index, tags: [] });
  const index: SubmissionIndex = {
    version: 1, handle: 'user', updatedAt: 1,
    entries: [
      { id: 1, creationTimeSeconds: 1, verdict: 'WRONG_ANSWER', problem: problem('A') },
      { id: 2, creationTimeSeconds: 2, verdict: 'OK', problem: problem('A') },
      { id: 3, creationTimeSeconds: 3, verdict: 'TIME_LIMIT_EXCEEDED', problem: problem('B') },
      { id: 4, creationTimeSeconds: 4, verdict: 'TESTING', problem: problem('C') }
    ]
  };
  assert.deepEqual(officialProblemStatuses(index), { '2295/A': 'solved', '2295/B': 'failed' });
});

test('开赛时间到达后才需要强制刷新比赛阶段', () => {
  const upcoming = contest(2000, 'BEFORE', 100);
  assert.equal(officialContestStartIsDue(upcoming, 99_999), false);
  assert.equal(officialContestStartIsDue(upcoming, 100_000), true);
  assert.equal(officialContestStartIsDue({ ...upcoming, phase: 'CODING' }, 100_000), false);
  assert.equal(officialContestStartIsDue({ ...upcoming, startTimeSeconds: undefined }, 100_000), false);
});

test('后台刷新在开赛时更新阶段，随后自动加载进行中题单', async () => {
  const MainPanel = loadMainPanel();
  let phase: Contest['phase'] = 'BEFORE';
  let phaseRefreshes = 0;
  const problemLoads: Array<[boolean, boolean]> = [];
  const panel = Object.create(MainPanel.prototype) as any;
  panel.refreshingOfficialContests = false;
  panel.deps = { contestsProvider: { refresh: async (force: boolean, notifyErrors: boolean) => {
    assert.equal(force, true);
    assert.equal(notifyErrors, false);
    phaseRefreshes += 1;
    phase = 'CODING';
  } } };
  panel.officialContests = () => [{ contest: { ...contest(2000, phase, 100) } }];
  panel.loadOfficialProblems = async (force: boolean, retryFailed: boolean) => {
    if (phase === 'CODING') problemLoads.push([force, retryFailed]);
  };

  await panel.refreshOfficialContestState(99_999);
  assert.equal(phaseRefreshes, 0);
  assert.equal(problemLoads.length, 0);
  await panel.refreshOfficialContestState(100_000);
  assert.equal(phaseRefreshes, 1);
  await panel.refreshOfficialContestState(115_000);
  assert.deepEqual(problemLoads, [[false, true]]);
});

test('进行中题单加载失败会自动重试，拿到题目后停止重复请求', async () => {
  const MainPanel = loadMainPanel();
  const loaded = { contestId: 2000, index: 'A', name: 'A', tags: [] };
  let requests = 0;
  const panel = Object.create(MainPanel.prototype) as any;
  panel.officialContests = () => [{ contest: contest(2000, 'CODING', 100) }];
  panel.officialProblemStates = new Map([[2000, { problems: [], error: '题目尚未开放', loading: false }]]);
  panel.deps = { api: { getContestProblems: async (contestId: number, force: boolean) => {
    assert.equal(contestId, 2000);
    assert.equal(force, true);
    requests += 1;
    return [loaded];
  } } };
  panel.postState = () => undefined;

  await panel.loadOfficialProblems(false, true);
  await panel.loadOfficialProblems(false, true);
  assert.equal(requests, 1);
  assert.deepEqual(panel.officialProblemStates.get(2000).problems, [loaded]);
});
