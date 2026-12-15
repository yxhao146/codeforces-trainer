import test from 'node:test';
import assert from 'node:assert/strict';
import { ContestRegistrationSync } from '../src/services/contestRegistrationSync';
import type { WebsiteClient } from '../src/api/websiteClient';
import type { ContestsProvider } from '../src/providers/contestsProvider';
import type { StorageService } from '../src/services/storageService';
import type { Contest, ContestRegistration } from '../src/types';

const contest = (id: number, phase: Contest['phase'] = 'BEFORE'): Contest => ({
  id, name: `Contest ${id}`, type: 'CF', phase, frozen: false, durationSeconds: 7200, startTimeSeconds: 2_000_000_000
});

function harness(registrations: ContestRegistration[], statuses: Array<{ contestId: number; registered: boolean; rated?: boolean }>) {
  const entries = [...registrations];
  let changes = 0;
  let requests = 0;
  const storage = {
    getContestRegistrations: () => [...entries],
    saveContestRegistration: async (registration: ContestRegistration) => {
      const index = entries.findIndex(item => item.handle === registration.handle && item.contestId === registration.contestId && item.mode === registration.mode);
      if (index >= 0) entries[index] = registration;
      else entries.push(registration);
    },
    removeContestRegistration: async (contestId: number, handle: string, mode: ContestRegistration['mode']) => {
      const index = entries.findIndex(item => item.handle === handle && item.contestId === contestId && item.mode === mode);
      if (index >= 0) entries.splice(index, 1);
    }
  } as unknown as StorageService;
  const website = {
    browserConnected: true,
    getContestRegistrationStatuses: async (_ids: number[]) => { requests += 1; return statuses; }
  } as unknown as WebsiteClient;
  const contests = { items: [contest(1), contest(2), contest(3), contest(4, 'FINISHED')] } as unknown as ContestsProvider;
  const sync = new ContestRegistrationSync(storage, website, contests, () => { changes += 1; });
  return { entries, sync, requests: () => requests, changes: () => changes };
}

test('同步网页报名和取消报名且不影响虚拟赛记录', async () => {
  const state = harness([
    { contestId: 1, handle: 'user', mode: 'regular', registeredAt: 1, verified: true, rated: true },
    { contestId: 2, handle: 'user', mode: 'virtual', registeredAt: 1, verified: true }
  ], [{ contestId: 1, registered: false }, { contestId: 2, registered: true }, { contestId: 3, registered: false }]);
  await state.sync.sync('user');
  assert.deepEqual(state.entries, [
    { contestId: 2, handle: 'user', mode: 'virtual', registeredAt: 1, verified: true },
    { contestId: 2, handle: 'user', mode: 'regular', registeredAt: state.entries[1]!.registeredAt, verified: true, rated: undefined }
  ]);
  assert.equal(state.entries[1]!.verified, true);
  assert.equal(state.changes(), 1);
});

test('官网仍已报名时保留插件记录的打星类型', async () => {
  const registration = { contestId: 2, handle: 'user', mode: 'regular' as const, registeredAt: 10, verified: true, rated: false };
  const state = harness([registration], [{ contestId: 1, registered: false }, { contestId: 2, registered: true }, { contestId: 3, registered: false }]);
  await state.sync.sync('user');
  assert.deepEqual(state.entries, [registration]);
  assert.equal(state.changes(), 0);
});

test('浏览器未连接时不发请求也不清空本地状态', async () => {
  const state = harness([{ contestId: 1, handle: 'user', mode: 'regular', registeredAt: 1 }], []);
  (state.sync as unknown as { website: { browserConnected: boolean } }).website.browserConnected = false;
  await state.sync.sync('user');
  assert.equal(state.requests(), 0);
  assert.equal(state.entries.length, 1);
});

test('官网横幅中的打星类型会更新已有正式报名记录', async () => {
  const state = harness([
    { contestId: 2, handle: 'user', mode: 'regular', registeredAt: 10, verified: true, rated: true }
  ], [{ contestId: 1, registered: false }, { contestId: 2, registered: true, rated: false }, { contestId: 3, registered: false }]);
  await state.sync.sync('user');
  assert.deepEqual(state.entries, [
    { contestId: 2, handle: 'user', mode: 'regular', registeredAt: 10, verified: true, rated: false }
  ]);
  assert.equal(state.changes(), 1);
});
