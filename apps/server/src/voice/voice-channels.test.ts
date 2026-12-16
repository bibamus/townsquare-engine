import { describe, expect, it } from 'vitest';
import { VoiceChannels, WHISPER_MAX_MEMBERS } from './voice-channels.js';

const ST = 'st';

function setup(players = ['a', 'b', 'c', 'd']) {
  const voice = new VoiceChannels(ST);
  for (const id of players) voice.addParticipant(id);
  return voice;
}

function channels(voice: VoiceChannels) {
  return Object.fromEntries(voice.view(ST, true, true).channels.map((c) => [c.id, c.memberIds]));
}

function whisper(voice: VoiceChannels, from: string, to: string) {
  const [invite] = voice.invite(from, [to]);
  voice.respondToInvite(to, invite!.id, true);
}

describe('VoiceChannels', () => {
  it('starts everyone in the square, hearing each other', () => {
    const voice = setup();
    expect(channels(voice)).toEqual({ square: [ST, 'a', 'b', 'c', 'd'] });
    expect(voice.canHear('a', 'b')).toBe(true);
    expect(voice.canHear('a', ST)).toBe(true);
    expect(voice.canHear('a', 'a')).toBe(false);
  });

  it('creates a whisper when an invite is accepted', () => {
    const voice = setup();
    whisper(voice, 'a', 'b');
    const view = voice.view(ST, true, true);
    const w = view.channels.find((c) => c.kind === 'whisper');
    expect(w?.memberIds).toEqual(['a', 'b']);
    expect(view.invites).toEqual([]);
    expect(voice.canHear('a', 'b')).toBe(true);
    expect(voice.canHear('c', 'a')).toBe(false);
    expect(voice.canHear('a', 'c')).toBe(false);
    expect(voice.canHear(ST, 'a')).toBe(false);
  });

  it('adds invitees to the inviter’s whisper and closes it when one member is left', () => {
    const voice = setup();
    whisper(voice, 'a', 'b');
    whisper(voice, 'b', 'c');
    const w = voice.view(ST, true, true).channels.find((c) => c.kind === 'whisper')!;
    expect(w.memberIds).toEqual(['a', 'b', 'c']);
    voice.returnToSquare('a');
    voice.returnToSquare('b');
    expect(channels(voice)).toEqual({ square: [ST, 'a', 'b', 'c', 'd'] });
  });

  it('declines and cancels invites', () => {
    const voice = setup();
    const [invite] = voice.invite('a', ['b']);
    voice.respondToInvite('b', invite!.id, false);
    expect(voice.view(ST, true, true).invites).toEqual([]);
    const [second] = voice.invite('a', ['b']);
    expect(() => voice.cancelInvite('c', second!.id)).toThrow('Invite not found');
    expect(() => voice.respondToInvite('c', second!.id, true)).toThrow('Invite not found');
    voice.cancelInvite('a', second!.id);
    expect(channels(voice)).toEqual({ square: [ST, 'a', 'b', 'c', 'd'] });
  });

  it('shows invites only to the people involved and the storyteller', () => {
    const voice = setup();
    voice.invite('a', ['b']);
    expect(voice.view('a', false, true).invites).toHaveLength(1);
    expect(voice.view('b', false, true).invites).toHaveLength(1);
    expect(voice.view('c', false, true).invites).toEqual([]);
    expect(voice.view(ST, true, true).invites).toHaveLength(1);
  });

  it('rejects invalid invites', () => {
    const voice = setup();
    expect(() => voice.invite(ST, ['a'])).toThrow();
    expect(() => voice.invite('a', [ST])).toThrow();
    expect(() => voice.invite('a', ['a'])).toThrow();
    expect(() => voice.invite('a', ['zz'])).toThrow('Player not found');
    voice.setWhispersAllowed(false);
    expect(() => voice.invite('a', ['b'])).toThrow('turned off whispers');
  });

  it('limits whisper size', () => {
    const players = Array.from({ length: WHISPER_MAX_MEMBERS + 1 }, (_, i) => `p${i}`);
    const voice = setup(players);
    for (let i = 1; i < WHISPER_MAX_MEMBERS; i++) whisper(voice, 'p0', `p${i}`);
    const [invite] = voice.invite('p0', [`p${WHISPER_MAX_MEMBERS}`]);
    expect(() => voice.respondToInvite(`p${WHISPER_MAX_MEMBERS}`, invite!.id, true)).toThrow(
      'full',
    );
  });

  it('lets the storyteller talk privately, move and return players', () => {
    const voice = setup();
    voice.talk(['a', 'b']);
    expect(channels(voice)).toEqual({ square: ['c', 'd'], storyteller: [ST, 'a', 'b'] });
    expect(voice.canHear('a', ST)).toBe(true);
    expect(voice.canHear('c', ST)).toBe(false);
    voice.talk(['c']);
    expect(channels(voice)).toEqual({ square: ['a', 'b', 'd'], storyteller: [ST, 'c'] });
    voice.move('d', 'storyteller');
    expect(channels(voice)).toEqual({ square: ['a', 'b'], storyteller: [ST, 'c', 'd'] });
    voice.returnToSquare('c');
    voice.returnToSquare('d');
    expect(channels(voice)).toEqual({ square: [ST, 'a', 'b', 'c', 'd'] });
    voice.talk(['a']);
    voice.talk([]);
    expect(channels(voice)).toEqual({ square: [ST, 'a', 'b', 'c', 'd'] });
  });

  it('moves players into whispers and returns everyone', () => {
    const voice = setup();
    whisper(voice, 'a', 'b');
    const w = voice.view(ST, true, true).channels.find((c) => c.kind === 'whisper')!;
    voice.move('c', w.id);
    expect(channels(voice)[w.id]).toEqual(['a', 'b', 'c']);
    expect(() => voice.move('c', 'w-nope')).toThrow('not found');
    expect(() => voice.move(ST, 'square')).toThrow();
    voice.talk(['d']);
    voice.returnAll();
    expect(channels(voice)).toEqual({ square: [ST, 'a', 'b', 'c', 'd'] });
  });

  it('mutes players for everyone, but never the storyteller', () => {
    const voice = setup();
    voice.setMuted('a', true);
    expect(voice.canHear('b', 'a')).toBe(false);
    expect(voice.canHear('a', 'b')).toBe(true);
    expect(() => voice.setMuted(ST, true)).toThrow();
    voice.muteAll(true);
    expect(voice.view(ST, true, true).mutedIds).toEqual(['a', 'b', 'c', 'd']);
    expect(voice.canHear('a', ST)).toBe(true);
    voice.muteAll(false);
    expect(voice.view(ST, true, true).mutedIds).toEqual([]);
  });

  it('silences the square at night and closes whispers', () => {
    const voice = setup();
    whisper(voice, 'a', 'b');
    voice.invite('c', ['d']);
    voice.setPhase('night');
    const view = voice.view(ST, true, true);
    expect(view.squareMuted).toBe(true);
    expect(view.invites).toEqual([]);
    expect(channels(voice)).toEqual({ square: [ST, 'a', 'b', 'c', 'd'] });
    expect(voice.canHear('a', 'b')).toBe(false);
    expect(voice.canHear('a', ST)).toBe(true);
    expect(() => voice.invite('a', ['b'])).toThrow('night');

    voice.talk(['a']);
    expect(voice.canHear('a', ST)).toBe(true);
    expect(voice.canHear(ST, 'a')).toBe(true);
    expect(voice.canHear('b', ST)).toBe(false);

    voice.setPhase('day');
    expect(channels(voice)).toEqual({ square: [ST, 'a', 'b', 'c', 'd'] });
    expect(voice.canHear('a', 'b')).toBe(true);
  });

  it('cleans up when participants leave', () => {
    const voice = setup();
    whisper(voice, 'a', 'b');
    voice.invite('c', ['d']);
    voice.setJoined('a', true);
    voice.removeParticipant('a');
    voice.removeParticipant('d');
    const view = voice.view(ST, true, true);
    expect(view.channels).toEqual([{ id: 'square', kind: 'square', memberIds: [ST, 'b', 'c'] }]);
    expect(view.invites).toEqual([]);
    expect(view.joinedIds).toEqual([]);
  });

  it('shows cameras to the channel, also through storyteller mutes', () => {
    const voice = setup();
    expect(voice.view(ST, true, true)).toMatchObject({
      videoAvailable: false,
      videoAllowed: true,
      cameraIds: [],
    });
    voice.setCamera('a', true);
    expect(voice.view(ST, true, true, true).cameraIds).toEqual([]);
    voice.setJoined('a', true);
    voice.setJoined('b', true);
    voice.setCamera('a', true);
    voice.setCamera('b', true);
    expect(voice.view('c', false, true, true)).toMatchObject({
      videoAvailable: true,
      cameraIds: ['a', 'b'],
    });
    expect(voice.view('c', false, false, true).videoAvailable).toBe(false);

    voice.setMuted('a', true);
    expect(voice.canHear('b', 'a')).toBe(false);
    expect(voice.canSee('b', 'a')).toBe(true);
    expect(voice.canSee('a', 'a')).toBe(false);
    whisper(voice, 'a', 'b');
    expect(voice.canSee('c', 'a')).toBe(false);
    expect(voice.canSee('b', 'a')).toBe(true);
    voice.returnAll();

    voice.setPhase('night');
    expect(voice.canSee('b', 'a')).toBe(false);
    expect(voice.canSee('a', ST)).toBe(true);
    voice.setPhase('day');

    voice.setJoined('b', false);
    expect(voice.view(ST, true, true, true).cameraIds).toEqual(['a']);
    voice.setVideoAllowed(false);
    expect(voice.isVideoAllowed()).toBe(false);
    expect(voice.view(ST, true, true, true)).toMatchObject({ videoAllowed: false, cameraIds: [] });
    voice.setVideoAllowed(true);
    voice.setCamera('a', true);
    voice.removeParticipant('a');
    expect(voice.view(ST, true, true, true).cameraIds).toEqual([]);
  });
});
