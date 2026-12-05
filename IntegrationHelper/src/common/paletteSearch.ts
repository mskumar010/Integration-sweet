/**
 * Pure Command Palette ranking & usage-boost engine.
 * Ported from CPI-Helper common/palette-search.js.
 */

export interface PaletteSearchItem {
  key?: string;
  label: string;
  id?: string;
  sub?: string;
  keywords?: string;
  boost?: number;
  hideWithoutQuery?: boolean;
  category?: string;
  run?: () => void | Promise<void>;
}

export interface PaletteUsageEntry {
  score: number;
  time: number;
}

export type PaletteUsageMap = Record<string, PaletteUsageEntry>;

export const PALETTE_USAGE_HALF_LIFE_MS = 30 * 24 * 60 * 60 * 1000;
export const PALETTE_USAGE_MAX_ENTRIES = 200;
export const PALETTE_USAGE_MAX_BOOST = 40;

export function paletteWordStart(text: string, token: string): boolean {
  for (let idx = text.indexOf(token); idx >= 0; idx = text.indexOf(token, idx + 1)) {
    if (idx === 0 || /[\s_\-./]/.test(text[idx - 1] || '')) return true;
  }
  return false;
}

function scoreToken(
  fields: { label: string; id: string; sub: string; keywords: string },
  token: string
): number {
  const { label, id, sub, keywords } = fields;
  if (label.startsWith(token)) return 100;
  if (id.startsWith(token)) return 90;
  if (paletteWordStart(label, token)) return 70;
  if (paletteWordStart(id, token)) return 60;
  if (label.includes(token)) return 50;
  if (id.includes(token)) return 40;
  if (paletteWordStart(keywords, token)) return 20;
  if (sub.includes(token)) return 10;
  return 0;
}

export function paletteSearch<T extends PaletteSearchItem>(
  items: readonly T[],
  query: string,
  limit = 50
): T[] {
  const tokens = String(query || '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const list = Array.isArray(items) ? items : [];

  if (tokens.length === 0) {
    return list
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => !item.hideWithoutQuery)
      .sort((a, b) => (b.item.boost || 0) - (a.item.boost || 0) || a.index - b.index)
      .slice(0, limit)
      .map(({ item }) => item);
  }

  const scored: Array<{ item: T; score: number; length: number }> = [];
  for (const item of list) {
    const fields = {
      label: String(item.label || '').toLowerCase(),
      id: String(item.id || '').toLowerCase(),
      sub: String(item.sub || '').toLowerCase(),
      keywords: String(item.keywords || '').toLowerCase(),
    };
    let score = 0;
    for (const token of tokens) {
      const tokenScore = scoreToken(fields, token);
      if (tokenScore === 0) {
        score = 0;
        break;
      }
      score += tokenScore;
    }
    if (score > 0) {
      scored.push({
        item,
        score: score + (item.boost || 0),
        length: fields.label.length,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.length - b.length);
  return scored.slice(0, limit).map(({ item }) => item);
}

export function paletteUsageScore(entry: PaletteUsageEntry | undefined, now: number): number {
  if (!entry || !(entry.score > 0)) return 0;
  return (
    entry.score * Math.pow(0.5, Math.max(0, now - (entry.time || 0)) / PALETTE_USAGE_HALF_LIFE_MS)
  );
}

export function paletteRecordPick(
  usage: PaletteUsageMap | undefined,
  key: string,
  now = Date.now()
): PaletteUsageMap {
  const next: PaletteUsageMap = { ...(usage || {}) };
  next[key] = { score: paletteUsageScore(next[key], now) + 1, time: now };
  const keys = Object.keys(next);
  if (keys.length > PALETTE_USAGE_MAX_ENTRIES) {
    keys
      .sort((a, b) => paletteUsageScore(next[b], now) - paletteUsageScore(next[a], now))
      .slice(PALETTE_USAGE_MAX_ENTRIES)
      .forEach((stale) => delete next[stale]);
  }
  return next;
}

export function paletteUsageBoost(
  usage: PaletteUsageMap | undefined,
  key: string,
  now = Date.now()
): number {
  const score = paletteUsageScore(usage?.[key], now);
  return score > 0
    ? Math.min(PALETTE_USAGE_MAX_BOOST, Math.round(12 * Math.log2(1 + score)))
    : 0;
}
