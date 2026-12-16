import { PageShell } from './components/PageShell.js';
import { RoomPage } from './pages/RoomPage.js';
import { HomePage } from './pages/HomePage.js';
import { matchRoomPath, usePathname } from './lib/router.js';

export function App() {
  const pathname = usePathname();
  const roomCode = matchRoomPath(pathname);

  // The room manages its own chrome (full-screen table, or PageShell for join/ended views).
  if (roomCode !== undefined) return <RoomPage rawCode={roomCode} />;

  return (
    <PageShell>
      {pathname === '/' ? (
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
    </PageShell>
  );
}
