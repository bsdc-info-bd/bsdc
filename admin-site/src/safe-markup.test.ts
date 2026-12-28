import { describe, expect, it } from 'vitest';
import { safeUrl } from './safe-markup';

describe('safeUrl', () => {
  it('accepts HTTPS URLs for images and CTAs', () => {
    expect(safeUrl('https://i.ibb.co/demo/creative.webp', true)).toBe(
      'https://i.ibb.co/demo/creative.webp',
    );
    expect(safeUrl('https://www.bsdc.info.bd/campaign')).toBe('https://www.bsdc.info.bd/campaign');
    expect(safeUrl('HTTPS://www.bsdc.info.bd/upper')).toBe('HTTPS://www.bsdc.info.bd/upper');
  });

  it('accepts root-relative destinations for the CTA but not for images', () => {
    expect(safeUrl('/p/launch')).toBe('/p/launch');
    expect(safeUrl('/p/launch', true)).toBeUndefined();
    expect(safeUrl('//evil.example/path')).toBeUndefined();
  });

  it('rejects non-HTTPS schemes and control characters', () => {
    expect(safeUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeUrl('http://www.bsdc.info.bd/insecure')).toBeUndefined();
    expect(safeUrl('/p\tevil')).toBeUndefined();
    expect(safeUrl('/p\\evil')).toBeUndefined();
    expect(safeUrl('')).toBeUndefined();
  });
});
