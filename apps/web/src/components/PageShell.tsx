import type { ReactNode } from 'react';
import { APP_NAME } from '@townsquare/shared';
import { navigate } from '../lib/router.js';
import { ServerStatus } from './ServerStatus.js';

/** Header, centred content and footer for everything except the full-screen game table. */
export function PageShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-slate-800 px-6 py-4">
        <a
          href="/"
          className="text-lg font-bold"
          onClick={(e) => {
            e.preventDefault();
            navigate('/');
          }}
        >
          {APP_NAME}
        </a>
      </header>
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col items-center justify-center gap-6 p-6">
        {children}
      </main>
      <footer className="flex flex-col items-center gap-1 p-4 text-xs text-slate-500">
        <ServerStatus />
      </footer>
    </div>
  );
}
