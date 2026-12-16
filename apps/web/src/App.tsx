import { useEffect, useState } from 'react';
import { APP_NAME, type HealthResponse } from '@townsquare/shared';

type ServerStatus =
  { state: 'loading' } | { state: 'ok'; health: HealthResponse } | { state: 'error' };

export function App() {
  const [status, setStatus] = useState<ServerStatus>({ state: 'loading' });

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
    <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center gap-6 p-6 text-center">
      <h1 className="text-4xl font-bold">{APP_NAME}</h1>
      <p className="text-slate-400">
        Open-source, self-hostable platform for storyteller-driven social deduction games.
      </p>
      <p role="status" className="text-sm">
        {status.state === 'loading' && 'Connecting to server…'}
        {status.state === 'ok' && `Server online (v${status.health.version})`}
        {status.state === 'error' && 'Server unreachable'}
      </p>
    </main>
  );
}
