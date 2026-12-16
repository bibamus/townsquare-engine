import { useState, type FormEvent } from 'react';
import {
  PLAYER_NAME_MAX_LENGTH,
  ROOM_CODE_LENGTH,
  playerNameSchema,
  roomCodeSchema,
} from '@townsquare/shared';
import { Button, Card, ErrorMessage, TextField } from '../components/ui.js';
import { api } from '../lib/api.js';
import { navigate, roomPath } from '../lib/router.js';
import { loadLastName, saveLastName, saveSession } from '../lib/session.js';

export function HomePage() {
  const [name, setName] = useState(loadLastName);
  const [code, setCode] = useState('');
  const [createError, setCreateError] = useState<string>();
  const [joinError, setJoinError] = useState<string>();
  const [creating, setCreating] = useState(false);

  const createRoom = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = playerNameSchema.safeParse(name);
    if (!parsed.success) return setCreateError(parsed.error.issues[0]?.message);
    setCreating(true);
    setCreateError(undefined);
    try {
      const session = await api.createRoom(parsed.data);
      saveLastName(parsed.data);
      saveSession(session);
      navigate(roomPath(session.roomCode));
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Could not create room');
      setCreating(false);
    }
  };

  const joinRoom = (e: FormEvent) => {
    e.preventDefault();
    const parsed = roomCodeSchema.safeParse(code);
    if (!parsed.success) return setJoinError(parsed.error.issues[0]?.message);
    navigate(roomPath(parsed.data));
  };

  return (
    <div className="grid w-full gap-6 md:grid-cols-2">
      <Card title="Host a game">
        <form className="flex flex-col gap-4" onSubmit={createRoom}>
          <TextField
            label="Your name"
            value={name}
            onChange={setName}
            maxLength={PLAYER_NAME_MAX_LENGTH}
            placeholder="Storyteller"
          />
          <ErrorMessage>{createError}</ErrorMessage>
          <Button type="submit" disabled={creating}>
            {creating ? 'Creating…' : 'Create room'}
          </Button>
        </form>
      </Card>
      <Card title="Join a game">
        <form className="flex flex-col gap-4" onSubmit={joinRoom}>
          <TextField
            label="Room code"
            value={code}
            onChange={(v) => setCode(v.toUpperCase())}
            maxLength={ROOM_CODE_LENGTH}
            placeholder="ABC234"
            className="font-mono uppercase tracking-widest"
          />
          <ErrorMessage>{joinError}</ErrorMessage>
          <Button type="submit">Join room</Button>
        </form>
      </Card>
    </div>
  );
}
