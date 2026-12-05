import { describe, expect, it } from 'vitest';
import { computeLineDiff } from '../src/common/textDiff';

describe('computeLineDiff', () => {
  it('reports unchanged when both inputs match', () => {
    const diff = computeLineDiff('a\nb\nc', 'a\nb\nc');
    expect(diff.changed).toBe(false);
    expect(diff.addedCount).toBe(0);
    expect(diff.removedCount).toBe(0);
    expect(diff.lines.every((l) => l.kind === 'equal')).toBe(true);
  });

  it('computes line-level additions and removals via LCS', () => {
    const diff = computeLineDiff('line1\noldLine\nline3', 'line1\nnewLine\nextra\nline3');
    expect(diff.changed).toBe(true);
    expect(diff.removedCount).toBe(1);
    expect(diff.addedCount).toBe(2);
    expect(diff.lines.some((l) => l.kind === 'removed' && l.text === 'oldLine')).toBe(true);
    expect(diff.lines.some((l) => l.kind === 'added' && l.text === 'newLine')).toBe(true);
    expect(diff.lines.some((l) => l.kind === 'added' && l.text === 'extra')).toBe(true);
  });
});
