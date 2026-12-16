import {
  SQUARE_CHANNEL_ID,
  STORYTELLER_CHANNEL_ID,
  WHISPER_CHANNEL_PREFIX,
  canHearInVoice,
  canSeeInVoice,
  voiceChannelKind,
  type GamePhase,
  type VoiceInviteView,
  type VoiceRules,
  type VoiceView,
} from '@townsquare/shared';
import { AppError } from '../errors.js';

/** Most players in one whisper. */
export const WHISPER_MAX_MEMBERS = 8;

/**
 * Who is in which voice channel, mutes and whisper invites of one room. Pure rules: the
 * media server routes audio according to {@link canHear}.
 */
export class VoiceChannels {
  /** Insertion order is join order. */
  private readonly channelOf = new Map<string, string>();
  /** Open whispers in creation order. */
  private readonly whispers = new Set<string>();
  private readonly invites = new Map<string, VoiceInviteView>();
  private readonly muted = new Set<string>();
  private readonly joined = new Set<string>();
  private readonly cameras = new Set<string>();
  private whispersAllowed = true;
  private videoAllowed = true;
  private squareMuted = false;
  private phase: GamePhase = 'setup';
  private nextId = 1;

  constructor(private readonly storytellerId: string) {
    this.addParticipant(storytellerId);
  }

  addParticipant(id: string): void {
    if (!this.channelOf.has(id)) this.channelOf.set(id, SQUARE_CHANNEL_ID);
  }

  removeParticipant(id: string): void {
    this.channelOf.delete(id);
    this.muted.delete(id);
    this.joined.delete(id);
    this.cameras.delete(id);
    for (const invite of this.invites.values()) {
      if (invite.fromId === id || invite.toId === id) this.invites.delete(invite.id);
    }
    this.cleanUp();
  }

  has(id: string): boolean {
    return this.channelOf.has(id);
  }

  setJoined(id: string, joined: boolean): void {
    if (!this.channelOf.has(id)) return;
    if (joined) this.joined.add(id);
    else {
      this.joined.delete(id);
      this.cameras.delete(id);
    }
  }

  /** Whether the participant is sending camera video (bookkeeping for the view). */
  setCamera(id: string, on: boolean): void {
    if (on && this.joined.has(id)) this.cameras.add(id);
    else this.cameras.delete(id);
  }

  isVideoAllowed(): boolean {
    return this.videoAllowed;
  }

  /** Storyteller: forbidding video clears every camera; the media server closes them. */
  setVideoAllowed(allowed: boolean): void {
    this.videoAllowed = allowed;
    if (!allowed) this.cameras.clear();
  }

  isJoined(id: string): boolean {
    return this.joined.has(id);
  }

  /** Ask players to join a private whisper (the inviter's whisper, or a new one). */
  invite(fromId: string, toIds: string[]): VoiceInviteView[] {
    this.requirePlayer(fromId);
    this.requireWhispersPossible();
    const fromChannel = this.channelOf.get(fromId);
    if (fromChannel === STORYTELLER_CHANNEL_ID) {
      throw new AppError('NOT_ALLOWED', 'You are talking to the storyteller');
    }
    const created: VoiceInviteView[] = [];
    for (const toId of new Set(toIds)) {
      if (toId === fromId) throw new AppError('NOT_ALLOWED', 'You cannot invite yourself');
      if (toId === this.storytellerId) {
        throw new AppError('NOT_ALLOWED', 'The storyteller cannot be invited to a whisper');
      }
      this.requirePlayer(toId);
      if (this.channelOf.get(toId) === fromChannel && fromChannel !== SQUARE_CHANNEL_ID) {
        continue;
      }
      for (const invite of this.invites.values()) {
        if (invite.fromId === fromId && invite.toId === toId) this.invites.delete(invite.id);
      }
      const invite = { id: `i-${this.nextId++}`, fromId, toId };
      this.invites.set(invite.id, invite);
      created.push(invite);
    }
    return created;
  }

  respondToInvite(actorId: string, inviteId: string, accept: boolean): void {
    const invite = this.invites.get(inviteId);
    if (!invite || invite.toId !== actorId) {
      throw new AppError('NOT_FOUND', 'Invite not found');
    }
    this.invites.delete(inviteId);
    if (!accept) return;
    this.requireWhispersPossible();
    if (this.channelOf.get(actorId) === STORYTELLER_CHANNEL_ID) {
      throw new AppError('NOT_ALLOWED', 'You are talking to the storyteller');
    }
    const fromChannel = this.channelOf.get(invite.fromId);
    if (fromChannel === undefined || fromChannel === STORYTELLER_CHANNEL_ID) {
      throw new AppError('NOT_ALLOWED', 'The whisper is no longer available');
    }
    if (fromChannel === this.channelOf.get(actorId) && fromChannel !== SQUARE_CHANNEL_ID) {
      return;
    }
    if (fromChannel === SQUARE_CHANNEL_ID) {
      const whisperId = `${WHISPER_CHANNEL_PREFIX}${this.nextId++}`;
      this.whispers.add(whisperId);
      this.channelOf.set(invite.fromId, whisperId);
      this.channelOf.set(actorId, whisperId);
    } else {
      if (this.membersOf(fromChannel).length >= WHISPER_MAX_MEMBERS) {
        throw new AppError('NOT_ALLOWED', 'This whisper is full');
      }
      this.channelOf.set(actorId, fromChannel);
    }
    this.cleanUp();
  }

  cancelInvite(actorId: string, inviteId: string): void {
    const invite = this.invites.get(inviteId);
    if (!invite || (invite.fromId !== actorId && actorId !== this.storytellerId)) {
      throw new AppError('NOT_FOUND', 'Invite not found');
    }
    this.invites.delete(inviteId);
  }

  /** Leave a whisper or the storyteller channel; the storyteller closes their channel. */
  returnToSquare(actorId: string): void {
    this.requireParticipant(actorId);
    if (actorId === this.storytellerId) {
      this.closeStorytellerChannel();
      return;
    }
    this.channelOf.set(actorId, SQUARE_CHANNEL_ID);
    this.cleanUp();
  }

  /** Storyteller: talk privately to exactly these players (`[]` closes the channel). */
  talk(playerIds: string[]): void {
    const ids = [...new Set(playerIds)];
    for (const id of ids) this.requirePlayer(id);
    this.closeStorytellerChannel();
    if (ids.length === 0) return;
    for (const id of ids) this.channelOf.set(id, STORYTELLER_CHANNEL_ID);
    this.channelOf.set(this.storytellerId, STORYTELLER_CHANNEL_ID);
    this.cleanUp();
  }

  /** Storyteller: move a player to the square, the storyteller channel or a whisper. */
  move(playerId: string, channelId: string): void {
    this.requirePlayer(playerId);
    if (channelId === STORYTELLER_CHANNEL_ID) {
      const group = this.membersOf(STORYTELLER_CHANNEL_ID).filter(
        (id) => id !== this.storytellerId,
      );
      this.talk([...group, playerId]);
      return;
    }
    if (channelId !== SQUARE_CHANNEL_ID && !this.whispers.has(channelId)) {
      throw new AppError('NOT_FOUND', 'Voice channel not found');
    }
    this.channelOf.set(playerId, channelId);
    this.cleanUp();
  }

  /** Storyteller: players muted by the storyteller cannot be heard by anyone. */
  setMuted(playerId: string, muted: boolean): void {
    this.requirePlayer(playerId);
    if (muted) this.muted.add(playerId);
    else this.muted.delete(playerId);
  }

  muteAll(muted: boolean): void {
    for (const id of this.channelOf.keys()) {
      if (id !== this.storytellerId) this.setMuted(id, muted);
    }
  }

  /** Storyteller: everyone back to the square. */
  returnAll(): void {
    for (const id of this.channelOf.keys()) this.channelOf.set(id, SQUARE_CHANNEL_ID);
    this.invites.clear();
    this.cleanUp();
  }

  setWhispersAllowed(allowed: boolean): void {
    this.whispersAllowed = allowed;
    if (!allowed) this.closeWhispers();
  }

  /** Night: whispers close and players in the square only hear the storyteller. */
  setPhase(phase: GamePhase): void {
    const wasNight = this.phase === 'night';
    this.phase = phase;
    if (phase === 'night') {
      this.closeWhispers();
      this.squareMuted = true;
    } else {
      this.squareMuted = false;
      if (wasNight) this.closeStorytellerChannel();
    }
  }

  rules(): VoiceRules {
    return {
      storytellerId: this.storytellerId,
      channelOf: (id) => this.channelOf.get(id),
      isMuted: (id) => this.muted.has(id),
      squareMuted: this.squareMuted,
    };
  }

  canHear(listenerId: string, speakerId: string): boolean {
    return canHearInVoice(this.rules(), listenerId, speakerId);
  }

  canSee(viewerId: string, senderId: string): boolean {
    return this.videoAllowed && canSeeInVoice(this.rules(), viewerId, senderId);
  }

  view(
    viewerId: string,
    isStoryteller: boolean,
    available: boolean,
    videoAvailable = false,
  ): VoiceView {
    const channelIds = [SQUARE_CHANNEL_ID];
    if (this.membersOf(STORYTELLER_CHANNEL_ID).length > 0) channelIds.push(STORYTELLER_CHANNEL_ID);
    channelIds.push(...this.whispers);
    return {
      available,
      channels: channelIds.map((id) => ({
        id,
        kind: voiceChannelKind(id),
        memberIds: this.membersOf(id),
      })),
      invites: [...this.invites.values()]
        .filter((i) => isStoryteller || i.fromId === viewerId || i.toId === viewerId)
        .map((i) => ({ ...i })),
      whispersAllowed: this.whispersAllowed,
      squareMuted: this.squareMuted,
      mutedIds: [...this.channelOf.keys()].filter((id) => this.muted.has(id)),
      joinedIds: [...this.channelOf.keys()].filter((id) => this.joined.has(id)),
      videoAvailable: available && videoAvailable,
      videoAllowed: this.videoAllowed,
      cameraIds: [...this.channelOf.keys()].filter((id) => this.cameras.has(id)),
    };
  }

  private membersOf(channelId: string): string[] {
    return [...this.channelOf].filter(([, c]) => c === channelId).map(([id]) => id);
  }

  private closeStorytellerChannel(): void {
    for (const [id, channel] of this.channelOf) {
      if (channel === STORYTELLER_CHANNEL_ID) this.channelOf.set(id, SQUARE_CHANNEL_ID);
    }
  }

  private closeWhispers(): void {
    for (const [id, channel] of this.channelOf) {
      if (this.whispers.has(channel)) this.channelOf.set(id, SQUARE_CHANNEL_ID);
    }
    this.whispers.clear();
    this.invites.clear();
  }

  /** Whispers need two players; the storyteller channel needs a player besides the storyteller. */
  private cleanUp(): void {
    for (const whisperId of this.whispers) {
      const members = this.membersOf(whisperId);
      if (members.length <= 1) {
        for (const id of members) this.channelOf.set(id, SQUARE_CHANNEL_ID);
        this.whispers.delete(whisperId);
      }
    }
    if (this.membersOf(STORYTELLER_CHANNEL_ID).every((id) => id === this.storytellerId)) {
      this.closeStorytellerChannel();
    }
  }

  private requireWhispersPossible(): void {
    if (!this.whispersAllowed) {
      throw new AppError('NOT_ALLOWED', 'The storyteller has turned off whispers');
    }
    if (this.phase === 'night') {
      throw new AppError('NOT_ALLOWED', 'Whispers are not possible at night');
    }
  }

  private requireParticipant(id: string): void {
    if (!this.channelOf.has(id)) throw new AppError('PLAYER_NOT_FOUND', 'Player not found');
  }

  private requirePlayer(id: string): void {
    this.requireParticipant(id);
    if (id === this.storytellerId) {
      throw new AppError('NOT_ALLOWED', 'This is not possible for the storyteller');
    }
  }
}
