import { describe, expect, it } from 'vitest';
import {
  addVisit,
  buildHistoryView,
  HISTORY_MAX_BYTES,
  HISTORY_MAX_RECENT,
  historyBytes,
  toggleFavorite,
  type VisitEntry,
} from '../src/common/visitHistory';

describe('visitHistory', () => {
  it('deduplicates repeated visits and promotes latest to end (newest first in view)', () => {
    let entries = addVisit([], { name: 'Flow_A', type: 'IFlow', url: '/a' });
    entries = addVisit(entries, { name: 'Flow_B', type: 'IFlow', url: '/b' });
    entries = addVisit(entries, { name: 'Flow_A', type: 'IFlow', url: '/a?v=2' });

    expect(entries).toHaveLength(2);
    const view = buildHistoryView(entries, { name: 'Flow_A', type: 'IFlow' });
    expect(view.recent[0]?.name).toBe('Flow_A');
    expect(view.recent[0]?.current).toBe(true);
    expect(view.recent[1]?.name).toBe('Flow_B');
  });

  it('caps recent items at HISTORY_MAX_RECENT while keeping favorites within byte limit', () => {
    let entries: VisitEntry[] = [];
    for (let i = 0; i < HISTORY_MAX_RECENT + 8; i++) {
      entries = addVisit(entries, {
        name: `Flow_${i}_${'x'.repeat(20)}`,
        type: 'IFlow',
        url: `https://tenant.hana.ondemand.com/shell/design/contentpackage/P/integrationflows/Flow_${i}`,
      });
    }
    expect(entries.length).toBeLessThanOrEqual(HISTORY_MAX_RECENT);
    expect(historyBytes(entries)).toBeLessThanOrEqual(HISTORY_MAX_BYTES);
  });

  it('toggles favorites and builds split view', () => {
    const entries = addVisit([], { name: 'Flow_Fav', fullName: 'Order Sync', type: 'IFlow', url: '/f' });
    const toggled = toggleFavorite(entries, { name: 'Flow_Fav', type: 'IFlow' });
    expect(toggled.ok).toBe(true);
    const view = buildHistoryView(toggled.entries, null);
    expect(view.favorites).toHaveLength(1);
    expect(view.favorites[0]?.label).toBe('Order Sync');
    expect(view.recent).toHaveLength(0);
  });
});
