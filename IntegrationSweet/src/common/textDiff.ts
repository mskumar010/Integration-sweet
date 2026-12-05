/**
 * Pure line-based LCS diff utility for TraceModal Changes tab.
 * Zero runtime dependencies. Caps LCS matrix size for huge payloads to stay responsive.
 */

export type DiffLineKind = 'equal' | 'added' | 'removed';

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  leftLine?: number;
  rightLine?: number;
}

export interface DiffSummary {
  lines: DiffLine[];
  addedCount: number;
  removedCount: number;
  changed: boolean;
}

const MAX_LCS_CELLS = 250_000;

export function computeLineDiff(beforeText: string, afterText: string): DiffSummary {
  if (beforeText === afterText) {
    const rawLines = beforeText === '' ? [] : beforeText.split(/\r?\n/);
    return {
      lines: rawLines.map((text, idx) => ({
        kind: 'equal',
        text,
        leftLine: idx + 1,
        rightLine: idx + 1,
      })),
      addedCount: 0,
      removedCount: 0,
      changed: false,
    };
  }

  const a = beforeText === '' ? [] : beforeText.split(/\r?\n/);
  const b = afterText === '' ? [] : afterText.split(/\r?\n/);

  // Trim common prefix/suffix to shrink LCS matrix
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  const result: DiffLine[] = [];

  for (let i = 0; i < prefix; i++) {
    result.push({ kind: 'equal', text: a[i]!, leftLine: i + 1, rightLine: i + 1 });
  }

  let addedCount = 0;
  let removedCount = 0;

  if (midA.length * midB.length > MAX_LCS_CELLS) {
    // Fast fallback for huge payloads: show removed block then added block
    midA.forEach((text, idx) => {
      removedCount++;
      result.push({ kind: 'removed', text, leftLine: prefix + idx + 1 });
    });
    midB.forEach((text, idx) => {
      addedCount++;
      result.push({ kind: 'added', text, rightLine: prefix + idx + 1 });
    });
  } else {
    const m = midA.length;
    const n = midB.length;
    const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));

    for (let i = m - 1; i >= 0; i--) {
      const row = dp[i]!;
      const nextRow = dp[i + 1]!;
      for (let j = n - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          row[j] = (nextRow[j + 1] ?? 0) + 1;
        } else {
          row[j] = Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        result.push({
          kind: 'equal',
          text: midA[i]!,
          leftLine: prefix + i + 1,
          rightLine: prefix + j + 1,
        });
        i++;
        j++;
      } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
        removedCount++;
        result.push({ kind: 'removed', text: midA[i]!, leftLine: prefix + i + 1 });
        i++;
      } else {
        addedCount++;
        result.push({ kind: 'added', text: midB[j]!, rightLine: prefix + j + 1 });
        j++;
      }
    }
    while (i < m) {
      removedCount++;
      result.push({ kind: 'removed', text: midA[i]!, leftLine: prefix + i + 1 });
      i++;
    }
    while (j < n) {
      addedCount++;
      result.push({ kind: 'added', text: midB[j]!, rightLine: prefix + j + 1 });
      j++;
    }
  }

  for (let k = 0; k < suffix; k++) {
    const leftIdx = a.length - suffix + k;
    const rightIdx = b.length - suffix + k;
    result.push({
      kind: 'equal',
      text: a[leftIdx]!,
      leftLine: leftIdx + 1,
      rightLine: rightIdx + 1,
    });
  }

  return {
    lines: result,
    addedCount,
    removedCount,
    changed: addedCount > 0 || removedCount > 0,
  };
}
