// Match clock that can be paused. Pure: every function takes the match and "now" in ms.
export function elapsedMs(m, now) {
  if (!m || m.startedAt == null) return 0;
  const end = m.finishedAt ?? m.pausedAt ?? now;
  return Math.max(0, end - m.startedAt - (m.pausedMs ?? 0));
}

export function pauseClock(m, now) {
  if (m.startedAt == null || m.finishedAt != null || m.pausedAt != null) return m;
  return { ...m, pausedAt: now };
}

// Undoing the winning point reopens a finished match: the time it sat finished is not match time.
export function reopenClock(m, finishedAt, now) {
  if (typeof finishedAt !== 'number') return m;
  return { ...m, pausedMs: (m.pausedMs ?? 0) + Math.max(0, now - finishedAt) };
}

export function resumeClock(m, now) {
  if (m.pausedAt == null) return m;
  const { pausedAt, ...rest } = m;
  return { ...rest, pausedMs: (m.pausedMs ?? 0) + (now - pausedAt) };
}
