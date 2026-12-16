import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  CHAT_TEXT_MAX_LENGTH,
  whisperKey,
  type ChatMessage,
  type RoomState,
} from '@townsquare/shared';
import { roundLabel } from '../lib/game.js';
import { inputClass, panelClass } from '../lib/useAction.js';
import type { SendChat } from '../lib/useRoomConnection.js';
import { Button, ErrorMessage } from './ui.js';

const TOWN = 'town';

export interface Conversation {
  /** `town`, or the {@link whisperKey} of the two members. */
  key: string;
  /** The two participants of a whisper. */
  members?: [string, string];
  messages: ChatMessage[];
}

/** The town chat followed by one conversation per whisper pair, in order of appearance. */
export function groupConversations(messages: readonly ChatMessage[]): Conversation[] {
  const town: Conversation = { key: TOWN, messages: [] };
  const byKey = new Map<string, Conversation>([[TOWN, town]]);
  for (const message of messages) {
    if (message.channel === 'public' || message.recipientId === undefined) {
      town.messages.push(message);
      continue;
    }
    const key = whisperKey(message.senderId, message.recipientId);
    let conversation = byKey.get(key);
    if (!conversation) {
      conversation = { key, members: [message.senderId, message.recipientId], messages: [] };
      byKey.set(key, conversation);
    }
    conversation.messages.push(message);
  }
  return [...byKey.values()];
}

export interface ChatPanelProps {
  state: RoomState;
  selfId: string;
  messages: ChatMessage[];
  send: SendChat;
  /** False while the panel sits in an inactive tab. */
  visible?: boolean;
}

/** Messages from others: whispers to `selfId`, and everything else they can read. */
export function chatCounts(
  messages: readonly ChatMessage[],
  selfId: string,
): { whispers: number; other: number } {
  let whispers = 0;
  let other = 0;
  for (const m of messages) {
    if (m.senderId === selfId) continue;
    if (m.channel !== 'public' && m.recipientId === selfId) whispers++;
    else other++;
  }
  return { whispers, other };
}

/** Town chat and private whispers; the storyteller can read every whisper. */
export function ChatPanel({ state, selfId, messages, send, visible = true }: ChatPanelProps) {
  const isStoryteller = state.storytellerId === selfId;
  const [active, setActive] = useState(TOWN);
  /** Whisper partner picked before any message was exchanged. */
  const [draftPartner, setDraftPartner] = useState<string>();
  /** Messages read per conversation (the open conversation counts as read). */
  const [seen, setSeen] = useState<Record<string, number>>({});
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLOListElement>(null);

  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of messages) {
      map.set(m.senderId, m.senderName);
      if (m.recipientId && m.recipientName) map.set(m.recipientId, m.recipientName);
    }
    for (const p of state.participants) map.set(p.id, p.name);
    return map;
  }, [messages, state.participants]);
  const nameOf = (id: string) => names.get(id) ?? 'Unknown';
  const present = new Set(state.participants.map((p) => p.id));

  const conversations = useMemo(() => {
    const list = groupConversations(messages);
    if (draftPartner && state.participants.some((p) => p.id === draftPartner)) {
      const key = whisperKey(selfId, draftPartner);
      if (!list.some((c) => c.key === key)) {
        list.push({ key, members: [selfId, draftPartner], messages: [] });
      }
    }
    return list;
  }, [messages, draftPartner, selfId, state.participants]);
  const current = conversations.find((c) => c.key === active) ?? conversations[0]!;
  const partnerId = current.members?.find((id) => id !== selfId);
  const isOwnConversation = !current.members || current.members.includes(selfId);
  const canWrite = isOwnConversation && (partnerId === undefined || present.has(partnerId));

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [current.key, current.messages.length, visible]);

  const label = (c: Conversation) => {
    if (!c.members) return 'Town';
    const [a, b] = c.members;
    if (a === selfId) return nameOf(b);
    if (b === selfId) return nameOf(a);
    return `${nameOf(a)} ↔ ${nameOf(b)}`;
  };

  const open = (key: string) => {
    setSeen((prev) => ({ ...prev, [current.key]: current.messages.length }));
    setActive(key);
    setError(undefined);
  };

  const startWhisper = (id: string) => {
    if (!id) return;
    setDraftPartner(id);
    open(whisperKey(selfId, id));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      const res = await send(trimmed, partnerId);
      if (res.ok) {
        setText('');
        setError(undefined);
      } else {
        setError(res.error.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const others = state.participants.filter((p) => p.id !== selfId);

  return (
    <section className={panelClass} aria-label="Chat">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm uppercase tracking-widest text-slate-400">Chat</h2>
        {others.length > 0 && (
          <select
            className={`${inputClass} py-1`}
            aria-label="Whisper to"
            value=""
            onChange={(e) => startWhisper(e.target.value)}
          >
            <option value="">Whisper to…</option>
            {others.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.role === 'storyteller' ? ' (storyteller)' : ''}
              </option>
            ))}
          </select>
        )}
      </div>

      <div role="tablist" aria-label="Conversations" className="flex flex-wrap gap-1">
        {conversations.map((c) => {
          const selected = c.key === current.key;
          const unread = selected ? 0 : c.messages.length - (seen[c.key] ?? 0);
          return (
            <button
              key={c.key}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => open(c.key)}
              className={`rounded-md px-2 py-1 text-xs ${
                selected
                  ? 'bg-indigo-500 text-white'
                  : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
            >
              {label(c)}
              {unread > 0 && (
                <span className="ml-1 rounded-full bg-amber-400 px-1.5 text-[10px] font-bold text-slate-950">
                  {unread}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <p className="text-xs text-slate-500">
        {!current.members
          ? 'Everyone can read the town chat.'
          : isStoryteller
            ? isOwnConversation
              ? 'Private between you and this player.'
              : 'Players whisper privately; as storyteller you can read along.'
            : 'Private — but the storyteller can read whispers.'}
      </p>

      <ol
        ref={listRef}
        aria-label={`Messages: ${label(current)}`}
        className="flex max-h-72 min-h-24 flex-col gap-2 overflow-y-auto rounded-md bg-slate-950/60 p-2 text-sm"
      >
        {current.messages.length === 0 && <li className="text-slate-500">No messages yet.</li>}
        {current.messages.map((m) => {
          const own = m.senderId === selfId;
          return (
            <li key={m.id} className={own ? 'text-right' : undefined}>
              <p className="text-xs text-slate-500">
                <span className={own ? 'text-indigo-300' : 'text-slate-300'}>
                  {own ? 'You' : nameOf(m.senderId)}
                </span>{' '}
                · {roundLabel(m.phase, m.round)}
              </p>
              <p className="whitespace-pre-wrap break-words text-slate-100">{m.text}</p>
            </li>
          );
        })}
      </ol>

      {canWrite ? (
        <form className="flex gap-2" onSubmit={(e) => void submit(e)}>
          <input
            className={`${inputClass} min-w-0 flex-1`}
            aria-label={partnerId ? `Whisper to ${nameOf(partnerId)}` : 'Message the town'}
            placeholder={partnerId ? `Whisper to ${nameOf(partnerId)}…` : 'Say something…'}
            value={text}
            maxLength={CHAT_TEXT_MAX_LENGTH}
            onChange={(e) => setText(e.target.value)}
          />
          <Button type="submit" disabled={busy || text.trim() === ''}>
            Send
          </Button>
        </form>
      ) : (
        isOwnConversation && (
          <p className="text-xs text-slate-500">{nameOf(partnerId!)} has left the room.</p>
        )
      )}
      <ErrorMessage>{error}</ErrorMessage>
    </section>
  );
}
