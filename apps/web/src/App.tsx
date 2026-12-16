import { APP_NAME } from '@townsquare/shared';
import { ServerStatus } from './components/ServerStatus.js';
import { RoomPage } from './pages/RoomPage.js';
import { HomePage } from './pages/HomePage.js';
import { matchRoomPath, navigate, usePathname } from './lib/router.js';

export function App() {
  const pathname = usePathname();
  const roomCode = matchRoomPath(pathname);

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
        {roomCode !== undefined ? (
          <RoomPage rawCode={roomCode} />
        ) : pathname === '/' ? (
          <div className="flex w-full max-w-3xl flex-col items-center gap-6">
            <p className="text-center text-slate-400">
              Open-source, self-hostable platform for storyteller-driven social deduction games.
            </p>
            <HomePage />
          </div>
        ) : (
          <p>
            Page not found.{' '}
            <a className="underline" href="/">
              Go home
            </a>
          </p>
        )}
      </main>
      <footer className="flex flex-col items-center gap-1 p-4 text-xs text-slate-500">
        <ServerStatus />
      </footer>
    </div>
  );
}
