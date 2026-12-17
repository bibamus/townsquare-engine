import {
  SQUARE_CHANNEL_ID,
  STORYTELLER_CHANNEL_ID,
  PRIVATE_CALL_CHANNEL_PREFIX,
  canHearInVoice,
  canSeeInVoice,
  voiceChannelKind,
  type GamePhase,
  type VoiceInviteView,
  type VoiceRules,
  type VoiceView,
} from '@townsquare/shared';
import { AppError } from '../errors.js';

/**
 * Who is in which voice channel, mutes and private call invites of one room. Pure rules: the
 * media server routes audio according to {@link canHear}.
 */
export class VoiceChannels {
  /** Insertion order is join order. */
  private readonly channelOf = new Map<string, string>();
  /** Open private calls in creation order. */
  private readonly calls = new Set<string>();
  private readonly invites = new Map<string, VoiceInviteView>();
  private readonly muted = new Set<string>();
  private readonly joined = new Set<string>();
  private readonly cameras = new Set<string>();
  private privateCallsAllowed = true;
  private videoAllowed = true;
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

  /**
   * Ask participants to join a private call (the inviter's call, or a new one). Calls with the
   * storyteller (as inviter or invitee) are possible even when private calls are off or at night.
   */
  invite(fromId: string, toIds: string[]): VoiceInviteView[] {
    this.requireParticipant(fromId);
    const fromChannel = this.channelOf.get(fromId);
    if (fromChannel === STORYTELLER_CHANNEL_ID) {
      throw new AppError(
        'NOT_ALLOWED',
        fromId === this.storytellerId
          ? 'End your private talk first'
          : 'You are talking to the storyteller',
      );
    }
    const created: VoiceInviteView[] = [];
    for (const toId of new Set(toIds)) {
      if (toId === fromId) throw new AppError('NOT_ALLOWED', 'You cannot invite yourself');
      this.requireParticipant(toId);
      this.requirePrivateCallsPossible(fromId, toId);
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
    this.requirePrivateCallsPossible(invite.fromId, actorId);
    if (this.channelOf.get(actorId) === STORYTELLER_CHANNEL_ID && actorId !== this.storytellerId) {
      throw new AppError('NOT_ALLOWED', 'You are talking to the storyteller');
    }
    const fromChannel = this.channelOf.get(invite.fromId);
    if (fromChannel === undefined || fromChannel === STORYTELLER_CHANNEL_ID) {
      throw new AppError('NOT_ALLOWED', 'The private call is no longer available');
    }
    if (fromChannel === this.channelOf.get(actorId) && fromChannel !== SQUARE_CHANNEL_ID) {
      return;
    }
    if (fromChannel === SQUARE_CHANNEL_ID) {
      const callId = `${PRIVATE_CALL_CHANNEL_PREFIX}${this.nextId++}`;
      this.calls.add(callId);
      this.channelOf.set(invite.fromId, callId);
      this.channelOf.set(actorId, callId);
    } else {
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

  /** Leave a private call or the storyteller channel; the storyteller closes their channel. */
  returnToSquare(actorId: string): void {
    this.requireParticipant(actorId);
    this.channelOf.set(actorId, SQUARE_CHANNEL_ID);
    this.cleanUp();
  }

  /** Storyteller: join an open private call without an invite. */
  joinCall(callId: string): void {
    if (!this.calls.has(callId)) throw new AppError('NOT_FOUND', 'Private call not found');
    this.channelOf.set(this.storytellerId, callId);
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

  /** Storyteller: move a player to the square, the storyteller channel or a private call. */
  move(playerId: string, channelId: string): void {
    this.requirePlayer(playerId);
    if (channelId === STORYTELLER_CHANNEL_ID) {
      const group = this.membersOf(STORYTELLER_CHANNEL_ID).filter(
        (id) => id !== this.storytellerId,
      );
      this.talk([...group, playerId]);
      return;
    }
    if (channelId !== SQUARE_CHANNEL_ID && !this.calls.has(channelId)) {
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

  setPrivateCallsAllowed(allowed: boolean): void {
    this.privateCallsAllowed = allowed;
    if (!allowed) this.closeCalls();
  }

  /** Night: private calls close (the square stays open); dawn closes the storyteller channel. */
  setPhase(phase: GamePhase): void {
    const wasNight = this.phase === 'night';
    this.phase = phase;
    if (phase === 'night') this.closeCalls();
    else if (wasNight) this.closeStorytellerChannel();
  }

  rules(): VoiceRules {
    return {
      storytellerId: this.storytellerId,
      channelOf: (id) => this.channelOf.get(id),
      isMuted: (id) => this.muted.has(id),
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
    channelIds.push(...this.calls);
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
      privateCallsAllowed: this.privateCallsAllowed,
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

  private closeCalls(): void {
    for (const [id, channel] of this.channelOf) {
      if (this.calls.has(channel)) this.channelOf.set(id, SQUARE_CHANNEL_ID);
    }
    this.calls.clear();
    this.invites.clear();
  }

  /**
   * Private calls need two members; the storyteller channel needs the storyteller and at least
   * one player.
   */
  private cleanUp(): void {
    for (const callId of this.calls) {
      const members = this.membersOf(callId);
      if (members.length <= 1) {
        for (const id of members) this.channelOf.set(id, SQUARE_CHANNEL_ID);
        this.calls.delete(callId);
      }
    }
    const storytellerChannel = this.membersOf(STORYTELLER_CHANNEL_ID);
    if (
      !storytellerChannel.includes(this.storytellerId) ||
      storytellerChannel.every((id) => id === this.storytellerId)
    ) {
      this.closeStorytellerChannel();
    }
  }

  /** Calls with the storyteller are exempt from the toggle and the night. */
  private requirePrivateCallsPossible(...participantIds: string[]): void {
    if (participantIds.includes(this.storytellerId)) return;
    if (!this.privateCallsAllowed) {
      throw new AppError('NOT_ALLOWED', 'The storyteller has turned off private calls');
    }
    if (this.phase === 'night') {
      throw new AppError('NOT_ALLOWED', 'Private calls are not possible at night');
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
