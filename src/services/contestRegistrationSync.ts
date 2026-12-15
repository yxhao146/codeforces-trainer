import type { WebsiteClient } from '../api/websiteClient';
import type { ContestsProvider } from '../providers/contestsProvider';
import type { StorageService } from './storageService';

export class ContestRegistrationSync {
  private pending?: Promise<void>;

  constructor(
    private readonly storage: StorageService,
    private readonly website: WebsiteClient,
    private readonly contests: ContestsProvider,
    private readonly onDidChange: () => void
  ) {}

  async sync(handle: string): Promise<void> {
    if (!handle || !this.website.browserConnected) return;
    if (this.pending) return this.pending;
    const contestIds = [...new Set(this.contests.items
      .filter(contest => contest.phase === 'BEFORE')
      .map(contest => contest.id))];
    if (!contestIds.length) return;
    const pending = this.run(handle, contestIds);
    this.pending = pending;
    try {
      await pending;
    } finally {
      if (this.pending === pending) this.pending = undefined;
    }
  }

  private async run(handle: string, contestIds: number[]): Promise<void> {
    const statuses = await this.website.getContestRegistrationStatuses(contestIds);
    let changed = false;
    for (const status of statuses) {
      const existing = this.storage.getContestRegistrations().find(item =>
        item.handle === handle && item.contestId === status.contestId && item.mode === 'regular');
      if (status.registered) {
        if (existing?.verified && (status.rated === undefined || existing.rated === status.rated)) continue;
        await this.storage.saveContestRegistration({
          contestId: status.contestId, handle, mode: 'regular', registeredAt: existing?.registeredAt ?? Date.now(),
          verified: true, rated: status.rated ?? existing?.rated
        });
        changed = true;
      } else if (existing) {
        await this.storage.removeContestRegistration(status.contestId, handle, 'regular');
        changed = true;
      }
    }
    if (changed) this.onDidChange();
  }
}
