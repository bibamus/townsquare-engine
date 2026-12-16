import type { GamePhase } from './game.js';

export const CHAT_TEXT_MAX_LENGTH = 500;
/** Per room; the oldest messages are dropped first. */
export const MAX_CHAT_MESSAGES = 1000;

export type ChatChannel = 'public' | 'whisper';

/** A town chat message, or a private whisper between two participants. */
export interface ChatMessage {
  id: string;
  channel: ChatChannel;
  senderId: string;
  /** Snapshot of the name, so messages of players who left stay readable. */
  senderName: string;
  /** Whispers only. */
  recipientId?: string;
  recipientName?: string;
  text: string;
  sentAt: number;
  phase: GamePhase;
  /** Night or day number at the time it was sent. */
  round: number;
}

/**
 * Town chat is public; whispers are visible to both participants and the storyteller
 * (who sees who talks to whom, and what they say).
 */
export function canSeeChatMessage(
  message: Pick<ChatMessage, 'channel' | 'senderId' | 'recipientId'>,
  viewerId: string,
  isStoryteller: boolean,
): boolean {
  return (
    message.channel === 'public' ||
    isStoryteller ||
    message.senderId === viewerId ||
    message.recipientId === viewerId
  );
}

/** Stable key of a whisper conversation (independent of who sent the message). */
export function whisperKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}
