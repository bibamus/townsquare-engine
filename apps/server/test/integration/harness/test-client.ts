import { io as connectSocket, type Socket } from 'socket.io-client';
import type {
  AckResponse,
  ChatMessage,
  ClientToServerEvents,
  ErrorCode,
  NominationView,
  RoomState,
  SeatView,
  ServerToClientEvents,
  SessionEndReason,
  SessionInfo,
  VoiceConsumerInfo,
  VoiceEndReason,
} from '@townsquare/shared';
import { chatViolations, playerViewViolations } from './invariants.js';

type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
type EventName = keyof ClientToServerEvents;
/** Arguments of a client event without the trailing ack callback. */
type EventArgs<E extends EventName> =
  Parameters<ClientToServerEvents[E]> extends [unknown]
    ? []
    : [payload: Parameters<ClientToServerEvents[E]>[0]];

export const DEFAULT_TIMEOUT_MS = 3000;

interface Waiter {
  predicate: (state: RoomState) => boolean;
  resolve: (state: RoomState) => void;
}

/** Every client created by a test, so they can be cleaned up and checked afterwards. */
const openClients = new Set<TestClient>();
const violations: string[] = [];

/**
 * Disconnects every client and returns the hidden-information leaks that were observed
 * since the last call.
 */
export function closeAllClients(): string[] {
  for (const client of openClients) client.disconnect();
  openClients.clear();
  return violations.splice(0);
}

/** One browser tab: a Socket.IO connection authenticated with a session token. */
export class TestClient {
  latest: RoomState | undefined;
  readonly history: RoomState[] = [];
  readonly endedReasons: SessionEndReason[] = [];
  /** Chat messages received on the current connection (history + live), oldest first. */
  readonly chat: ChatMessage[] = [];
  private chatWaiters: (() => void)[] = [];
  /** Audio this client receives, by consumer ID. */
  readonly consumers = new Map<string, VoiceConsumerInfo>();
  /** Latest `voice:speaking` IDs. */
  speaking: string[] = [];
  readonly voiceEnded: VoiceEndReason[] = [];
  private voiceWaiters: (() => void)[] = [];
  private socket: ClientSocket | undefined;
  private waiters: Waiter[] = [];

  private constructor(
    private readonly url: string,
    readonly name: string,
    readonly session: SessionInfo,
    /** Players' views are checked for leaks; the storyteller sees everything. */
    private readonly checkViews: boolean,
  ) {}

  get playerId(): string {
    return this.session.playerId;
  }

  /** Connects and resolves with the first room state. */
  static async connect(
    url: string,
    name: string,
    session: SessionInfo,
    options: { checkViews?: boolean } = {},
  ): Promise<TestClient> {
    const client = new TestClient(url, name, session, options.checkViews ?? true);
    await client.reconnect();
    return client;
  }

  /** Opens a new socket with the same session token (e.g. after a page reload). */
  async reconnect(): Promise<RoomState> {
    this.socket?.disconnect();
    const socket: ClientSocket = connectSocket(this.url, {
      auth: { sessionToken: this.session.sessionToken },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    this.socket = socket;
    openClients.add(this);
    socket.on('room:state', (state) => this.receive(state));
    socket.on('session:ended', ({ reason }) => this.endedReasons.push(reason));
    socket.on('chat:history', (messages) => {
      this.chat.splice(0, this.chat.length);
      for (const message of messages) this.receiveChat(message);
    });
    socket.on('chat:message', (message) => this.receiveChat(message));
    this.consumers.clear();
    socket.on('voice:consumer', (consumer) => {
      this.consumers.set(consumer.id, consumer);
      this.notifyVoice();
    });
    socket.on('voice:consumerClosed', ({ consumerId }) => {
      this.consumers.delete(consumerId);
      this.notifyVoice();
    });
    socket.on('voice:speaking', ({ playerIds }) => {
      this.speaking = playerIds;
      this.notifyVoice();
    });
    socket.on('voice:ended', ({ reason }) => {
      this.voiceEnded.push(reason);
      this.consumers.clear();
      this.notifyVoice();
    });

    const connected = new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', (err) => reject(err));
    });
    const firstState = this.next(() => true, 'the first state');
    // Avoid an unhandled rejection of `firstState` when the connection is refused.
    firstState.catch(() => undefined);
    await connected;
    return firstState;
  }

  disconnect(): void {
    this.socket?.disconnect();
    this.socket = undefined;
    openClients.delete(this);
  }

  get connected(): boolean {
    return this.socket?.connected ?? false;
  }

  private receiveChat(message: ChatMessage): void {
    this.chat.push(message);
    if (this.checkViews) {
      violations.push(...chatViolations(message, this.playerId).map((v) => `${this.name}: ${v}`));
    }
    const waiters = this.chatWaiters;
    this.chatWaiters = [];
    for (const notify of waiters) notify();
  }

  /** Resolves once a received chat message matches the predicate. */
  waitForChat(
    predicate: (message: ChatMessage) => boolean,
    label = 'chat message',
    timeoutMs = DEFAULT_TIMEOUT_MS,
  ): Promise<ChatMessage> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.chatWaiters = this.chatWaiters.filter((w) => w !== check);
        reject(new Error(`${this.name}: timed out waiting for ${label}`));
      }, timeoutMs);
      const check = () => {
        const found = this.chat.find(predicate);
        if (found) {
          clearTimeout(timer);
          resolve(found);
        } else {
          this.chatWaiters.push(check);
        }
      };
      check();
    });
  }

  /** IDs of the speakers this client currently receives audio from, sorted. */
  get hearing(): string[] {
    return this.sendersOf('audio');
  }

  /** IDs of the players this client currently receives video from, sorted. */
  get seeing(): string[] {
    return this.sendersOf('video');
  }

  private sendersOf(kind: VoiceConsumerInfo['kind']): string[] {
    return [...this.consumers.values()]
      .filter((c) => c.kind === kind)
      .map((c) => c.speakerId)
      .sort();
  }

  private notifyVoice(): void {
    const waiters = this.voiceWaiters;
    this.voiceWaiters = [];
    for (const notify of waiters) notify();
  }

  /** Resolves once the voice events received so far satisfy the predicate. */
  waitForVoice(
    predicate: (client: TestClient) => boolean,
    label = 'voice state',
    timeoutMs = DEFAULT_TIMEOUT_MS,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.voiceWaiters = this.voiceWaiters.filter((w) => w !== check);
        reject(
          new Error(
            `${this.name}: timed out waiting for ${label}; hearing ${this.hearing.join()}; seeing ${this.seeing.join()}`,
          ),
        );
      }, timeoutMs);
      const check = () => {
        if (predicate(this)) {
          clearTimeout(timer);
          resolve();
        } else {
          this.voiceWaiters.push(check);
        }
      };
      check();
    });
  }

  private receive(state: RoomState): void {
    this.latest = state;
    this.history.push(state);
    if (this.checkViews) {
      violations.push(
        ...playerViewViolations(state, this.playerId).map((v) => `${this.name}: ${v}`),
      );
    }
    this.notifyVoice();
    const waiters = this.waiters;
    this.waiters = [];
    for (const waiter of waiters) {
      if (waiter.predicate(state)) waiter.resolve(state);
      else this.waiters.push(waiter);
    }
  }

  /** The current state if it matches, otherwise the next matching state. */
  waitFor(
    predicate: (state: RoomState) => boolean,
    label = 'state',
    timeoutMs = DEFAULT_TIMEOUT_MS,
  ): Promise<RoomState> {
    if (this.latest && predicate(this.latest)) return Promise.resolve(this.latest);
    return this.next(predicate, label, timeoutMs);
  }

  /** The next matching state, ignoring the current one. */
  next(
    predicate: (state: RoomState) => boolean,
    label = 'state',
    timeoutMs = DEFAULT_TIMEOUT_MS,
  ): Promise<RoomState> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== waiter);
        reject(
          new Error(
            `${this.name}: timed out waiting for ${label}; last state: ${JSON.stringify(this.latest?.game)}`,
          ),
        );
      }, timeoutMs);
      const waiter: Waiter = {
        predicate,
        resolve: (state) => {
          clearTimeout(timer);
          resolve(state);
        },
      };
      this.waiters.push(waiter);
    });
  }

  /** Resolves on the next socket-level event. */
  once(event: 'disconnect' | 'connect_error', timeoutMs = DEFAULT_TIMEOUT_MS): Promise<unknown> {
    const socket = this.requireSocket();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${this.name}: no ${event}`)), timeoutMs);
      socket.once(event as 'disconnect', (arg: unknown) => {
        clearTimeout(timer);
        resolve(arg);
      });
    });
  }

  /** Sends an event and resolves with the ack. The sender's new state arrives before it. */
  emit<E extends EventName>(event: E, ...args: EventArgs<E>): Promise<AckResponse<unknown>> {
    return this.emitRaw(event, ...args);
  }

  /** Like {@link emit}, but without payload type checks (for malformed input). */
  emitRaw(event: string, ...args: unknown[]): Promise<AckResponse<unknown>> {
    const socket = this.requireSocket();
    return new Promise((resolve, reject) => {
      (socket.timeout(DEFAULT_TIMEOUT_MS).emit as (...a: unknown[]) => void)(
        event,
        ...args,
        (err: Error | null, response: AckResponse<unknown>) =>
          err ? reject(new Error(`${this.name}: no ack for ${event}`)) : resolve(response),
      );
    });
  }

  /** Sends an event and throws unless the server accepted it. */
  async ok<E extends EventName>(event: E, ...args: EventArgs<E>): Promise<RoomState> {
    const response = await this.emit(event, ...args);
    if (!response.ok) {
      throw new Error(
        `${this.name}: ${event} failed with ${response.error.code}: ${response.error.message}`,
      );
    }
    return this.state;
  }

  /** Sends an event and returns the error code it was rejected with. */
  async fails<E extends EventName>(event: E, ...args: EventArgs<E>): Promise<ErrorCode> {
    const response = await this.emit(event, ...args);
    if (response.ok) throw new Error(`${this.name}: ${event} unexpectedly succeeded`);
    return response.error.code;
  }

  get state(): RoomState {
    if (!this.latest) throw new Error(`${this.name} has not received a state yet`);
    return this.latest;
  }

  get mySeat(): SeatView | undefined {
    return this.state.setup.seats.find((s) => s.playerId === this.playerId);
  }

  get openNomination(): NominationView | undefined {
    return this.state.game.nominations.find((n) => n.status !== 'closed');
  }

  private requireSocket(): ClientSocket {
    if (!this.socket) throw new Error(`${this.name} is not connected`);
    return this.socket;
  }
}
