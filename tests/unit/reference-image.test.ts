import { describe, it, expect } from 'vitest';
import { parseReferenceImage, referenceImageUnsupported, withReferenceImage } from '../../server/ai/reference-image';
import { createRequirementContext } from '../../server/ai/requirements';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('Design from a picture', () => {
  it('accepts an image data URL and ignores a missing one', () => {
    expect(parseReferenceImage(undefined)).toBeNull();
    expect(parseReferenceImage('')).toBeNull();
    const image = parseReferenceImage(PNG)!;
    expect(image.dataUrl).toBe(PNG);
    expect(image.bytes).toBeGreaterThan(0);
    expect(image.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses things that are not pictures, and oversized pictures', () => {
    expect(() => parseReferenceImage('https://example.com/a.png')).toThrow(/PNG, JPEG/);
    expect(() => parseReferenceImage('data:image/svg+xml;base64,PHN2Zz4=')).toThrow(/PNG, JPEG/);
    expect(() => parseReferenceImage(`data:image/jpeg;base64,${'A'.repeat(9_000_000)}`)).toThrow(/too large/);
    try { parseReferenceImage(42); } catch (e: any) { expect(e.status).toBe(400); }
  });

  it('puts the picture and its instructions before the request, keeping any layout render', () => {
    const image = parseReferenceImage(PNG);
    const plain = withReferenceImage('Build it', image) as any[];
    expect(plain[0]).toEqual({ type: 'image_url', image_url: { url: PNG } });
    expect(plain[1].text).toMatch(/wiring diagram/);
    expect(plain.at(-1)).toEqual({ type: 'text', text: 'Build it' });

    const render = [{ type: 'text', text: 'round 2' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,xx' } }];
    expect(withReferenceImage(render, image)).toHaveLength(4);
    expect(withReferenceImage('Build it', null)).toBe('Build it');
  });

  it('only allows models that can see', () => {
    expect(referenceImageUnsupported('gemini-4-hydrogen')).toBeNull();
    expect(referenceImageUnsupported('some-text-model')).toMatch(/cannot read pictures/);
  });

  it('logs only the size and hash of the picture, not the picture', () => {
    const withPicture = createRequirementContext({ prompt: '', systemVoltage: 12, referenceImage: PNG });
    const without = createRequirementContext({ prompt: '', systemVoltage: 12 });
    expect(withPicture.referenceImage?.dataUrl).toBe(PNG);
    expect(JSON.stringify(withPicture.inputSnapshot)).not.toContain('base64');
    expect((withPicture.inputSnapshot as any).referenceImage.sha256).toBe(withPicture.referenceImage!.sha256);
    expect(withPicture.inputHash).not.toBe(without.inputHash);
  });
});
