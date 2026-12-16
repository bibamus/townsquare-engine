import { describe, expect, it } from 'vitest';
import { effectiveAlignment, hasPublicReminders, reminderOptions, tokenImage } from './grimoire.js';
import type { Role } from './script/index.js';

const role = (fields: Partial<Role> & Pick<Role, 'id' | 'team'>): Role => ({
  name: fields.id,
  ability: '',
  ...fields,
});

describe('tokenImage', () => {
  it('uses a single image for every alignment', () => {
    const r = role({ id: 'a', team: 'townsfolk', image: 'a.png' });
    expect(tokenImage(r)).toBe('a.png');
    expect(tokenImage(r, 'evil')).toBe('a.png');
    expect(tokenImage(role({ id: 'b', team: 'demon', image: '' }))).toBeUndefined();
  });

  it('flips to the second image when the alignment differs from the team', () => {
    const r = role({ id: 'a', team: 'townsfolk', image: ['good.png', 'evil.png'] });
    expect(tokenImage(r)).toBe('good.png');
    expect(tokenImage(r, 'good')).toBe('good.png');
    expect(tokenImage(r, 'evil')).toBe('evil.png');
    expect(tokenImage(role({ id: 'b', team: 'minion', image: ['m.png'] }), 'good')).toBe('m.png');
  });

  it('picks unaligned / good / evil images for travellers', () => {
    const r = role({ id: 't', team: 'traveller', image: ['u.png', 'g.png', 'e.png'] });
    expect(tokenImage(r)).toBe('u.png');
    expect(tokenImage(r, 'good')).toBe('g.png');
    expect(tokenImage(r, 'evil')).toBe('e.png');
  });
});

describe('reminders', () => {
  const roles = [
    role({ id: 'a', team: 'townsfolk', reminders: ['A1', 'A1', 'A2'], remindersGlobal: ['AG'] }),
    role({ id: 'b', team: 'minion', reminders: ['B1'] }),
  ];

  it('offers reminders of characters in play and global reminders of all', () => {
    expect(reminderOptions(roles, new Set(['b']))).toEqual([
      { roleId: 'a', text: 'AG', global: true },
      { roleId: 'b', text: 'B1', global: false },
    ]);
    expect(reminderOptions(roles, new Set(['a'])).map((o) => o.text)).toEqual(['A1', 'A2', 'AG']);
  });

  it('detects public reminders and effective alignment', () => {
    expect(hasPublicReminders(role({ id: 'x', team: 'fabled' }))).toBe(false);
    expect(
      hasPublicReminders(
        role({ id: 'x', team: 'fabled', special: [{ type: 'reminder', name: 'public' }] }),
      ),
    ).toBe(true);
    expect(effectiveAlignment(roles[0])).toBe('good');
    expect(effectiveAlignment(roles[0], 'evil')).toBe('evil');
    expect(effectiveAlignment(undefined)).toBeUndefined();
  });
});
