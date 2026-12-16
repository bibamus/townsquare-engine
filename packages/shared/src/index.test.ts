import { describe, expect, it } from 'vitest';
import { normalizeId } from './index.js';

describe('normalizeId', () => {
  it.each([
    ['villageelder', 'villageelder'],
    ['village_elder', 'villageelder'],
    ['Village Elder', 'villageelder'],
    ["Ol' Grump", 'olgrump'],
    ['Al-Bert2', 'albert2'],
  ])('normalises %s to %s', (input, expected) => {
    expect(normalizeId(input)).toBe(expected);
  });
});
