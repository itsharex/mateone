import { describe, expect, it } from 'vitest';
import {
  computeVirtualWindow,
  formatResultCell,
  RESULT_OVERSCAN,
  RESULT_ROW_HEIGHT,
  RESULT_VIEWPORT_HEIGHT,
} from '../features/database/DbQueryResultCard';

describe('database result virtualization and perf stress', () => {
  it('caps rendered DOM rows to a tiny window across 5,000 rows', () => {
    const total = 5000;
    for (const scrollTop of [0, 14_000, 70_000, 139_000]) {
      const w = computeVirtualWindow(
        total,
        scrollTop,
        RESULT_VIEWPORT_HEIGHT,
        RESULT_ROW_HEIGHT,
        RESULT_OVERSCAN,
      );
      const rendered = w.end - w.start;
      expect(rendered).toBeGreaterThan(0);
      expect(rendered).toBeLessThanOrEqual(45);
      expect(w.topPad + rendered * RESULT_ROW_HEIGHT + w.bottomPad).toBe(
        total * RESULT_ROW_HEIGHT,
      );
    }
    expect(computeVirtualWindow(0, 0)).toEqual({
      start: 0,
      end: 0,
      topPad: 0,
      bottomPad: 0,
    });
  });

  it('sorts and filters 5,000 rows x 20 columns (100,000 cells) rapidly', () => {
    const rows: unknown[][] = Array.from({ length: 5000 }, (_, i) => [
      i,
      `user_${i}@corp.test`,
      i % 7 === 0 ? 'timeout' : 'ok',
      ...Array.from({ length: 17 }, (_, c) => `val_${i}_${c}`),
    ]);
    const t0 = performance.now();
    const filtered = rows.filter((r) =>
      r.some((cell) => {
        if (cell === null || cell === undefined) return false;
        const s = typeof cell === 'string' ? cell : formatResultCell(cell);
        return s.includes('timeout');
      }),
    );
    const sorted = [...filtered].sort((a, b) => Number(b[0]) - Number(a[0]));
    const elapsed = performance.now() - t0;
    expect(sorted.length).toBe(Math.floor(4999 / 7) + 1);
    expect(elapsed).toBeLessThan(150);
  });
});
