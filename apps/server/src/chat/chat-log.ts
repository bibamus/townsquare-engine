import { randomUUID } from 'node:crypto';
import { MAX_CHAT_MESSAGES, canSeeChatMessage, type ChatMessage } from '@townsquare/shared';

export interface ChatLogOptions {
  now?: () => number;
  maxMessages?: number;
}

/** Town chat and whispers of one room. */
export class ChatLog {
  private messages: ChatMessage[] = [];
  private readonly now: () => number;
  private readonly maxMessages: number;

  constructor(options: ChatLogOptions = {}) {
    this.now = options.now ?? Date.now;
    this.maxMessages = options.maxMessages ?? MAX_CHAT_MESSAGES;
  }

  post(message: Omit<ChatMessage, 'id' | 'sentAt'>): ChatMessage {
    const stored: ChatMessage = { id: randomUUID(), sentAt: this.now(), ...message };
    this.messages.push(stored);
    if (this.messages.length > this.maxMessages) {
      this.messages.splice(0, this.messages.length - this.maxMessages);
    }
    return stored;
  }

  /** Messages the viewer may see, oldest first. */
  visibleTo(viewerId: string, isStoryteller: boolean): ChatMessage[] {
    return this.messages.filter((m) => canSeeChatMessage(m, viewerId, isStoryteller));
  }
}
