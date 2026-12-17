import { useState } from 'react';
import type { RoomState } from '@townsquare/shared';
import { Button } from './ui.js';

export interface LobbyViewProps {
  state: RoomState;
  selfId: string;
  shareUrl: string;
  onLeave: () => void;
  onKick: (playerId: string) => void;
  /** Per-player voice volumes (0..1); sliders are shown only when provided. */
  volumes?: Record<string, number>;
  onVolume?: (playerId: string, volume: number) => void;
}

export function LobbyView({
  state,
  selfId,
  shareUrl,
  onLeave,
  onKick,
  volumes,
  onVolume,
}: LobbyViewProps) {
  const [copied, setCopied] = useState(false);
  const isStoryteller = state.storytellerId === selfId;
  const playerCount = state.participants.filter((p) => p.role === 'player').length;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable (e.g. insecure context); the link is still visible.
    }
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <section className="flex flex-col items-center gap-2 text-center">
        <p className="text-xs uppercase tracking-widest text-slate-400">Room code</p>
        <p className="font-mono text-3xl font-bold tracking-[0.3em]" data-testid="room-code">
          {state.code}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2 text-sm">
          <code className="rounded bg-slate-900 px-2 py-1 text-slate-300">{shareUrl}</code>
          <Button variant="secondary" onClick={copyLink}>
            {copied ? 'Copied!' : 'Copy link'}
          </Button>
        </div>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
        <header className="mb-2 flex items-baseline justify-between">
          <h3 className="font-semibold">Players</h3>
          <span className="text-sm text-slate-400">
            {playerCount} / {state.maxPlayers}
          </span>
        </header>
        <ul className="flex flex-col divide-y divide-slate-800" aria-label="Participants">
          {state.participants.map((p) => (
            <li key={p.id} className="flex items-center gap-3 py-2">
              <span
                className={`h-2.5 w-2.5 rounded-full ${p.connected ? 'bg-emerald-400' : 'bg-slate-600'}`}
                title={p.connected ? 'Online' : 'Offline'}
                aria-label={p.connected ? 'Online' : 'Offline'}
              />
              <span className="flex-1 truncate">
                {p.name}
                {p.id === selfId && <span className="ml-2 text-xs text-slate-400">(you)</span>}
              </span>
              {volumes && onVolume && p.id !== selfId && (
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  className="w-20"
                  aria-label={`Volume of ${p.name}`}
                  value={volumes[p.id] ?? 1}
                  onChange={(e) => onVolume(p.id, Number(e.target.value))}
                />
              )}
              {p.role === 'storyteller' && (
                <span className="rounded-full bg-indigo-500/20 px-2 py-0.5 text-xs text-indigo-200">
                  Storyteller
                </span>
              )}
              {isStoryteller && p.role === 'player' && (
                <Button
                  variant="danger"
                  className="px-2 py-1 text-xs"
                  onClick={() => onKick(p.id)}
                  aria-label={`Remove ${p.name}`}
                >
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
        {playerCount === 0 && (
          <p className="mt-4 text-sm text-slate-400">Share the room code to invite players.</p>
        )}
      </section>

      <div className="flex justify-end">
        <Button variant="secondary" onClick={onLeave}>
          {isStoryteller ? 'Close room' : 'Leave room'}
        </Button>
      </div>
    </div>
  );
}
