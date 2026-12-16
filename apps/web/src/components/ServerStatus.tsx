import { useEffect, useState } from 'react';
import type { HealthResponse } from '@townsquare/shared';

type ServerStatusState =
  { state: 'loading' } | { state: 'ok'; health: HealthResponse } | { state: 'error' };

export function ServerStatus() {
  const [status, setStatus] = useState<ServerStatusState>({ state: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/health', { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<HealthResponse>;
      })
      .then((health) => setStatus({ state: 'ok', health }))
      .catch(() => {
        if (!controller.signal.aborted) setStatus({ state: 'error' });
      });
    return () => controller.abort();
  }, []);

  return (
    <span role="status">
      {status.state === 'loading' && 'Connecting to server…'}
      {status.state === 'ok' && `Server online (v${status.health.version})`}
      {status.state === 'error' && 'Server unreachable'}
    </span>
  );
}
