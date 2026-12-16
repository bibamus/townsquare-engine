import { describe, expect, it } from 'vitest';
import { matchRoomPath, roomPath } from './router.js';

describe('router helpers', () => {
  it('matches room paths', () => {
    expect(matchRoomPath('/room/ABC234')).toBe('ABC234');
    expect(matchRoomPath('/room/abc234/')).toBe('abc234');
    expect(matchRoomPath('/')).toBeUndefined();
    expect(matchRoomPath('/room/')).toBeUndefined();
    expect(matchRoomPath('/room/A/B')).toBeUndefined();
  });

  it('builds room paths', () => {
    expect(roomPath('ABC234')).toBe('/room/ABC234');
  });
});
