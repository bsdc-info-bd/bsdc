import { describe, expect, it } from 'vitest';
import { EMPTY_BILLBOARD, draftPayload, validateBillboardDraft } from './billboards';

describe('billboard draft contract', () => {
  it('serializes targeting and scheduling without paid-ad fields', () => {
    const payload = draftPayload({
      ...EMPTY_BILLBOARD,
      internalName: 'Community announcement',
      targetTags: 'Android, Web',
      excludedPaths: '/settings',
      startsAt: '2026-12-24T10:00',
      endsAt: '2026-12-25T10:00',
    });
    expect(payload).toMatchObject({
      internal_name: 'Community announcement',
      target_tags: ['Android', 'Web'],
      excluded_paths: ['/settings'],
      target_platforms: ['web', 'android'],
    });
    expect(payload).not.toHaveProperty('bid');
    expect(payload).not.toHaveProperty('budget');
  });

  it('rejects unsafe body markup and badges', () => {
    expect(
      validateBillboardDraft({ ...EMPTY_BILLBOARD, bodyMarkdown: '<script>alert(1)</script>' }),
    ).toContain('Body contains markup outside the approved safe subset.');
    expect(
      validateBillboardDraft({ ...EMPTY_BILLBOARD, badgeLabel: 'Sponsored' as never }),
    ).not.toContain('Badge must be Sponsored, Announcement, or empty.');
    expect(
      validateBillboardDraft({ ...EMPTY_BILLBOARD, badgeLabel: 'Click here' as never }),
    ).toContain('Badge must be Sponsored, Announcement, or empty.');
  });

  it('allowlists raw HTML in Markdown and accepts case-insensitive HTTPS URLs', () => {
    expect(
      validateBillboardDraft({
        ...EMPTY_BILLBOARD,
        internalName: 'Markup validation',
        bodyMarkdown: 'Before <svg>bad</svg> after',
      }),
    ).toContain('Body contains markup outside the approved safe subset.');
    expect(
      validateBillboardDraft({
        ...EMPTY_BILLBOARD,
        internalName: 'Raw HTML validation',
        bodyHtml: '<svg>bad</svg>',
      }),
    ).toContain('Body contains markup outside the approved safe subset.');
    expect(
      validateBillboardDraft({
        ...EMPTY_BILLBOARD,
        internalName: 'Case insensitive HTTPS',
        bodyMarkdown: 'Read <https://www.bsdc.info.bd/docs>',
        bodyHtml: '<p>Safe <strong>markup</strong></p>',
        imageUrl: 'HTTPS://i.ibb.co/demo/upper.webp',
        ctaUrl: 'HTTPS://www.bsdc.info.bd/upper',
      }),
    ).toEqual([]);
  });

  it('rejects unsafe destinations, weights and schedules', () => {
    expect(validateBillboardDraft({ ...EMPTY_BILLBOARD, ctaUrl: 'javascript:alert(1)' })).toContain(
      'CTA must be an HTTPS or local path URL.',
    );
    expect(validateBillboardDraft({ ...EMPTY_BILLBOARD, ctaUrl: '/' })).not.toContain(
      'CTA must be an HTTPS or local path URL.',
    );
    expect(validateBillboardDraft({ ...EMPTY_BILLBOARD, ctaUrl: '/p\\evil' })).toContain(
      'CTA must be an HTTPS or local path URL.',
    );
    expect(validateBillboardDraft({ ...EMPTY_BILLBOARD, priorityWeight: 11 })).toContain(
      'Rotation weight must be 1–10.',
    );
    expect(
      validateBillboardDraft({
        ...EMPTY_BILLBOARD,
        startsAt: '2026-12-25T10:00',
        endsAt: '2026-12-24T10:00',
      }),
    ).toContain('End must be after start.');
  });
});
