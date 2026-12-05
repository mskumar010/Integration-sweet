/**
 * Per-tenant visited artifact history & favorites.
 * Pure functional logic respecting chrome.storage.sync 8 KB item quota.
 * Ported from CPI-Helper common/visit-history.js.
 */

export interface VisitEntry {
  name: string;
  fullName?: string;
  url: string;
  type: string;
  favorit?: boolean;
}

export interface VisitViewItem extends VisitEntry {
  label: string;
  current: boolean;
}

export interface HistoryView {
  favorites: VisitViewItem[];
  recent: VisitViewItem[];
}

export const HISTORY_MAX_RECENT = 15;
export const HISTORY_MAX_FAVORITES = 20;
export const HISTORY_MAX_BYTES = 7600;
export const HISTORY_MAX_FAVORITE_BYTES = 5600;

export function historyBytes(entries: VisitEntry[]): number {
  return new TextEncoder().encode(JSON.stringify(entries)).length;
}

function isSameArtifact(a: Pick<VisitEntry, 'name' | 'type'>, b: Pick<VisitEntry, 'name' | 'type'>): boolean {
  return String(a.name) === String(b.name) && a.type === b.type;
}

export function historyLabel(entry: VisitEntry): string {
  return entry.fullName && entry.fullName !== 'undefined' && entry.fullName !== 'null'
    ? entry.fullName
    : String(entry.name);
}

export function isCleanVisitEntry(entry: unknown): entry is VisitEntry {
  if (!entry || typeof entry !== 'object') return false;
  const candidate = entry as Partial<VisitEntry>;
  if (typeof candidate.name !== 'string' || typeof candidate.url !== 'string') return false;
  const name = candidate.name.trim();
  if (!name || name.startsWith('{') || name.startsWith('[') || /[{}"']/.test(name)) return false;
  return true;
}

export function trimHistory(entries: VisitEntry[]): VisitEntry[] {
  const clean = entries.filter(isCleanVisitEntry);
  let surplus = clean.filter((entry) => !entry.favorit).length - HISTORY_MAX_RECENT;
  let list = clean.filter((entry) => entry.favorit || surplus-- <= 0);
  while (historyBytes(list) > HISTORY_MAX_BYTES) {
    const oldest = list.findIndex((entry) => !entry.favorit);
    if (oldest < 0) break;
    list = list.filter((_, index) => index !== oldest);
  }
  return list;
}

export function addVisit(entries: unknown, visit: VisitEntry): VisitEntry[] {
  const list = Array.isArray(entries) ? entries.filter(isCleanVisitEntry) : [];
  if (!isCleanVisitEntry(visit)) {
    return trimHistory(list);
  }
  const previous = list.find((entry) => isSameArtifact(entry, visit));
  const rest = list.filter((entry) => !isSameArtifact(entry, visit));
  rest.push({ ...visit, favorit: Boolean(previous?.favorit) });
  return trimHistory(rest);
}

export function toggleFavorite(
  entries: unknown,
  artifact: Pick<VisitEntry, 'name' | 'type'>
): { entries: VisitEntry[]; ok: boolean; error?: string } {
  const list = Array.isArray(entries) ? entries.filter(isCleanVisitEntry) : [];
  const target = list.find((entry) => isSameArtifact(entry, artifact));
  if (!target) {
    return { entries: list, ok: false, error: 'This artifact is not in the history anymore.' };
  }
  if (!target.favorit) {
    const favorites = list.filter((entry) => entry.favorit);
    if (
      favorites.length >= HISTORY_MAX_FAVORITES ||
      historyBytes([...favorites, target]) > HISTORY_MAX_FAVORITE_BYTES
    ) {
      return {
        entries: list,
        ok: false,
        error: `No room for more favorites (up to ${HISTORY_MAX_FAVORITES}), remove one first.`,
      };
    }
  }
  const toggled = list.map((entry) =>
    entry === target ? { ...entry, favorit: !entry.favorit } : entry
  );
  return { entries: trimHistory(toggled), ok: true };
}

export function buildHistoryView(
  entries: unknown,
  current: { name: string; type: string } | null
): HistoryView {
  const view: HistoryView = { favorites: [], recent: [] };
  const list = Array.isArray(entries) ? entries.filter(isCleanVisitEntry) : [];
  for (let i = list.length - 1; i >= 0; i--) {
    const entry = list[i];
    if (!entry) continue;
    const item: VisitViewItem = {
      ...entry,
      label: historyLabel(entry),
      url: String(entry.url || '').replace('?section=ARTIFACTS?section=ARTIFACTS', '?section=ARTIFACTS'),
      current: Boolean(current && isSameArtifact(entry, current)),
    };
    if (entry.favorit) {
      view.favorites.push(item);
    } else {
      view.recent.push(item);
    }
  }
  return view;
}
