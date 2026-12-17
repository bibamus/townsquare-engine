import { describe, expect, it } from 'vitest';
import { safeImageUrl } from './url.js';

describe('safeImageUrl', () => {
  it('allows http(s) and inline images only', () => {
    expect(safeImageUrl('https://example.com/bg.jpg')).toBe('https://example.com/bg.jpg');
    expect(safeImageUrl('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(safeImageUrl('data:text/html,<p>')).toBeUndefined();
    expect(safeImageUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeImageUrl('bg.jpg')).toBeUndefined();
    expect(safeImageUrl('/icons/bg.jpg')).toBe('/icons/bg.jpg');
    expect(safeImageUrl('//evil.example/bg.jpg')).toBeUndefined();
    expect(safeImageUrl('/\\evil.example/bg.jpg')).toBeUndefined();
    expect(safeImageUrl(undefined)).toBeUndefined();
  });
});
