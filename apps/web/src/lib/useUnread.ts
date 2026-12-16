import { useState } from 'react';

/**
 * How many of `total` items arrived since the view was last `active`. Items present when the
 * hook mounts count as read; a shrinking total (e.g. a new game) resets the baseline.
 */
export function useUnread(total: number, active: boolean): number {
  const [seen, setSeen] = useState(total);
  if ((active && seen !== total) || total < seen) setSeen(total);
  return active ? 0 : Math.max(0, total - seen);
}

/** Whether `key` changed since the view was last `active`. */
export function useChanged(key: string, active: boolean): boolean {
  const [seen, setSeen] = useState(key);
  if (active && seen !== key) setSeen(key);
  return !active && key !== seen;
}
