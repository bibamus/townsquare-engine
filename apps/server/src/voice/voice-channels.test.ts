import { describe, expect, it } from 'vitest';
import { VoiceChannels } from './voice-channels.js';

const ST = 'st';

function setup(players = ['a', 'b', 'c', 'd']) {
  const voice = new VoiceChannels(ST);
  for (const id of players) voice.addParticipant(id);
  return voice;
}

function channels(voice: VoiceChannels) {
  return Object.fromEntries(voice.view(ST, true, true).channels.map((c) => [c.id, c.memberIds]));
}

function call(voice: VoiceChannels, from: string, to: string) {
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

  it('creates a private call when an invite is accepted', () => {
    const voice = setup();
    call(voice, 'a', 'b');
    const view = voice.view(ST, true, true);
    const w = view.channels.find((c) => c.kind === 'call');
    expect(w?.memberIds).toEqual(['a', 'b']);
    expect(view.invites).toEqual([]);
    expect(voice.canHear('a', 'b')).toBe(true);
    expect(voice.canHear('c', 'a')).toBe(false);
    expect(voice.canHear('a', 'c')).toBe(false);
    expect(voice.canHear(ST, 'a')).toBe(false);
  });

  it('adds invitees to the inviter’s call and closes it when one member is left', () => {
    const voice = setup();
    call(voice, 'a', 'b');
    call(voice, 'b', 'c');
    const w = voice.view(ST, true, true).channels.find((c) => c.kind === 'call')!;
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
    expect(() => voice.invite('a', ['a'])).toThrow();
    expect(() => voice.invite('a', ['zz'])).toThrow('Player not found');
    voice.setPrivateCallsAllowed(false);
    expect(() => voice.invite('a', ['b'])).toThrow('turned off private calls');
  });

  it('lets the storyteller invite, be invited and join private calls', () => {
    const voice = setup();
    call(voice, ST, 'a');
    expect(channels(voice)).toEqual({ square: ['b', 'c', 'd'], 'call-2': [ST, 'a'] });
    expect(voice.canHear('a', ST)).toBe(true);
    expect(voice.canHear('b', ST)).toBe(false);
    call(voice, 'b', ST);
    expect(channels(voice)).toEqual({ square: ['a', 'c', 'd'], 'call-4': [ST, 'b'] });
    voice.returnToSquare(ST);
    expect(channels(voice)).toEqual({ square: [ST, 'a', 'b', 'c', 'd'] });

    call(voice, 'a', 'b');
    const id = voice.view(ST, true, true).channels.find((c) => c.kind === 'call')!.id;
    voice.joinCall(id);
    expect(channels(voice)[id]).toEqual([ST, 'a', 'b']);
    expect(() => voice.joinCall('call-nope')).toThrow('not found');
    expect(() => voice.joinCall('storyteller')).toThrow('not found');
  });

  it('exempts calls with the storyteller from the toggle and the night', () => {
    const voice = setup();
    voice.setPrivateCallsAllowed(false);
    expect(() => voice.invite('a', ['b'])).toThrow('turned off private calls');
    call(voice, 'a', ST);
    voice.setPrivateCallsAllowed(true);
    voice.setPhase('night');
    expect(() => voice.invite('a', ['b'])).toThrow('not possible at night');
    call(voice, ST, 'b');
    expect(channels(voice)).toEqual({ square: ['a', 'c', 'd'], 'call-4': [ST, 'b'] });
  });

  it('closes the storyteller channel when the storyteller leaves it', () => {
    const voice = setup();
    voice.talk(['a', 'b']);
    expect(() => voice.invite(ST, ['c'])).toThrow('End your private talk first');
    call(voice, 'c', 'd');
    const [invite] = voice.invite('c', [ST]);
    voice.respondToInvite(ST, invite!.id, true);
    expect(channels(voice)).toEqual({ square: ['a', 'b'], 'call-2': [ST, 'c', 'd'] });

    voice.talk(['a']);
    expect(channels(voice)).toEqual({
      square: ['b'],
      storyteller: [ST, 'a'],
      'call-2': ['c', 'd'],
    });
    voice.joinCall('call-2');
    expect(channels(voice)).toEqual({ square: ['a', 'b'], 'call-2': [ST, 'c', 'd'] });
  });

  it('has no limit on private call size', () => {
    const players = Array.from({ length: 20 }, (_, i) => `p${i}`);
    const voice = setup(players);
    for (let i = 1; i < players.length; i++) call(voice, 'p0', `p${i}`);
    expect(
      voice.view(ST, true, true).channels.find((c) => c.kind === 'call')?.memberIds,
    ).toHaveLength(20);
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

  it('moves players into private calls and returns everyone', () => {
    const voice = setup();
    call(voice, 'a', 'b');
    const w = voice.view(ST, true, true).channels.find((c) => c.kind === 'call')!;
    voice.move('c', w.id);
    expect(channels(voice)[w.id]).toEqual(['a', 'b', 'c']);
    expect(() => voice.move('c', 'call-nope')).toThrow('not found');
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

  it('keeps the square open at night but closes and blocks private calls', () => {
    const voice = setup();
    call(voice, 'a', 'b');
    voice.invite('c', ['d']);
    voice.setPhase('night');
    const view = voice.view(ST, true, true);
    expect(view.invites).toEqual([]);
    expect(channels(voice)).toEqual({ square: [ST, 'a', 'b', 'c', 'd'] });
    expect(voice.canHear('a', 'b')).toBe(true);
    expect(voice.canHear('a', ST)).toBe(true);
    expect(() => voice.invite('a', ['b'])).toThrow('night');

    voice.talk(['a']);
    expect(voice.canHear('a', ST)).toBe(true);
    expect(voice.canHear(ST, 'a')).toBe(true);
    expect(voice.canHear('b', ST)).toBe(false);
    expect(voice.canHear('b', 'c')).toBe(true);

    voice.setPhase('day');
    expect(channels(voice)).toEqual({ square: [ST, 'a', 'b', 'c', 'd'] });
    expect(voice.canHear('a', 'b')).toBe(true);
    call(voice, 'a', 'b');
    expect(voice.canHear('c', 'a')).toBe(false);
  });

  it('cleans up when participants leave', () => {
    const voice = setup();
    call(voice, 'a', 'b');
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
    call(voice, 'a', 'b');
    expect(voice.canSee('c', 'a')).toBe(false);
    expect(voice.canSee('b', 'a')).toBe(true);
    voice.returnAll();

    voice.setPhase('night');
    expect(voice.canSee('b', 'a')).toBe(true);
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
