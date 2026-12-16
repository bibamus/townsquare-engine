import { describe, expect, it } from 'vitest';
import { spatialLayerFor } from './voice-media.js';

describe('spatialLayerFor', () => {
  it('picks the smallest simulcast layer that fills the tile', () => {
    expect(spatialLayerFor(60)).toBe(0);
    expect(spatialLayerFor(120)).toBe(0);
    expect(spatialLayerFor(121)).toBe(1);
    expect(spatialLayerFor(240)).toBe(1);
    expect(spatialLayerFor(241)).toBe(2);
    expect(spatialLayerFor(4320)).toBe(2);
  });
});
