/** Reject browser evidence if the runner sleeps or stops scheduling for ten seconds. */
export function watchContinuity() {
  let previous = Date.now();
  let maxGapMs = 0;
  let interruption: {from: string; to: string; gapMs: number} | null = null;
  const check = () => {
    const now = Date.now();
    const gapMs = now - previous;
    maxGapMs = Math.max(maxGapMs, gapMs);
    if (!interruption && (gapMs > 10000 || gapMs < -1000)) {
      interruption = {from: new Date(previous).toISOString(), to: new Date(now).toISOString(), gapMs};
    }
    previous = now;
  };
  const timer = setInterval(check, 1000);
  return {
    snapshot() { check(); return {maxGapMs, interruption}; },
    assert() {
      check();
      if (interruption) throw new Error(`Browser run interrupted by a runner clock/scheduling gap (${interruption.gapMs} ms); retain this run and repeat it uninterrupted`);
    },
    stop() { check(); clearInterval(timer); },
  };
}
