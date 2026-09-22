import {afterEach, expect, it, vi} from 'vitest';
import {watchContinuity} from './continuity.mjs';
afterEach(() => vi.useRealTimers());
it('accepts the real cache-expiry wait when the runner keeps scheduling', () => {
  vi.useFakeTimers();
  const watch = watchContinuity();
  vi.advanceTimersByTime(31000);
  expect(() => watch.assert()).not.toThrow();
  expect(watch.snapshot()).toEqual({maxGapMs: 1000, interruption: null});
  watch.stop();
});
it('rejects a sleep even before the first overdue timer callback', () => {
  vi.useFakeTimers();
  const watch = watchContinuity();
  vi.setSystemTime(Date.now() + 15 * 60000);
  expect(() => watch.assert()).toThrow('Browser run interrupted');
  expect(watch.snapshot().interruption?.gapMs).toBe(900000);
  vi.advanceTimersByTime(2000);
  expect(() => watch.assert()).toThrow('Browser run interrupted');
  watch.stop();
});
it('records a scheduler gap and stops its timer during cleanup', () => {
  vi.useFakeTimers();
  const watch = watchContinuity();
  vi.setSystemTime(Date.now() + 20000);
  vi.advanceTimersByTime(1000);
  expect(watch.snapshot().interruption?.gapMs).toBe(21000);
  watch.stop();
  expect(vi.getTimerCount()).toBe(0);
});
