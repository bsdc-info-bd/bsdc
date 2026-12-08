import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clearOfflineStore,
  deleteOfflineRecord,
  ensureOfflineOwner,
  getOfflineRecord,
  OFFLINE_BUCKETS,
  putOfflineRecord,
  summarizeOfflineStorage,
} from '@/lib/offline/offline-store';
import {
  clampPrefetchCount,
  clearSyncPolicy,
  DEFAULT_SYNC_POLICY,
  formatStorageBytes,
  readSyncPolicy,
  saveSyncPolicy,
  shouldAutoSync,
} from '@/lib/offline/sync-policy';
import {
  buildCollectionPageJsonLd,
  buildFaqPageJsonLd,
  buildNoticeAnnouncementJsonLd,
  buildVendorStoreJsonLd,
} from '@/lib/seo/engine';
import { buildPostJsonLd } from '@/lib/seo/post-schema';
import {
  effectiveMimeType,
  IMAGE_TYPES,
  MAX_BYTES,
  MAX_RAW_CAMERA_BYTES,
} from '@/lib/storage/media-contract';
import { onRequestGet as getAppVersion } from '../../functions/api/app/version';
import type { Post } from '@/lib/content/post-repository';

const REPO_ROOT = resolve(__dirname, '../../..');

describe('R10 Media Upload & Rendering Hardening', () => {
  it('accepts jfif, bmp, and application/octet-stream mobile image selections safely', () => {
    expect(IMAGE_TYPES).toContain('image/bmp');
    expect(MAX_RAW_CAMERA_BYTES).toBeGreaterThan(MAX_BYTES.image);
    expect(effectiveMimeType({ type: 'image/jfif', name: 'camera.jfif' })).toBe('image/jpeg');
    expect(effectiveMimeType({ type: 'IMAGE/X-MS-BMP', name: 'shot.bmp' })).toBe('image/bmp');
    expect(effectiveMimeType({ type: 'application/octet-stream', name: 'IMG_2026.JPG' })).toBe(
      'image/jpeg',
    );
    expect(effectiveMimeType({ type: '', name: 'avatar.webp' })).toBe('image/webp');
    expect(effectiveMimeType({ type: 'application/pdf', name: 'doc.jpg' })).toBe('application/pdf');
  });

  it('passes allowLocalDev on all CORS replies in /api/media/upload and /api/media/providers', () => {
    const uploadSrc = readFileSync(
      resolve(REPO_ROOT, 'main-site/functions/api/media/upload.ts'),
      'utf8',
    );
    const providersSrc = readFileSync(
      resolve(REPO_ROOT, 'main-site/functions/api/media/providers.ts'),
      'utf8',
    );
    expect(uploadSrc).toContain('checkStaff: false');
    expect(uploadSrc).toContain('verifyLiveStaffCaller');
    expect(uploadSrc).not.toMatch(/return failure\([^)]+, origin\);/);
    expect(uploadSrc).not.toMatch(/return json\([^)]+, origin\);/);
    expect(providersSrc).toContain('allowLocalDev');
  });

  it('enables 3-attempt retry, ASCII filename sanitization, and encoding fallback in _media.ts', () => {
    const mediaSrc = readFileSync(resolve(REPO_ROOT, 'main-site/functions/_media.ts'), 'utf8');
    expect(mediaSrc).toContain('UPSTREAM_ATTEMPTS = 3');
    expect(mediaSrc).toContain('sanitizeUploadFilename');
    expect(mediaSrc).toContain('retryDelayMs');
    expect(mediaSrc).toContain('isUnsupportedImgbbPayload');
  });

  it('includes transient retry and manual retry recovery in edge proxy and MediaImage', () => {
    const proxySrc = readFileSync(resolve(REPO_ROOT, 'main-site/functions/media/i.ts'), 'utf8');
    const imgSrc = readFileSync(
      resolve(REPO_ROOT, 'main-site/src/components/media/MediaImage.tsx'),
      'utf8',
    );
    expect(proxySrc).toContain('sniffMimeFromBytes');
    expect(proxySrc).toContain('TRANSIENT_PROXY_STATUSES');
    expect(imgSrc).toContain('handleManualRetry');
    expect(imgSrc).toContain('animate-pulse');
  });
});

describe('R10 Offline-First Store & Sync Policy (G-01..G-03 compliant)', () => {
  beforeEach(async () => {
    await clearOfflineStore();
    clearSyncPolicy();
  });

  afterEach(async () => {
    await clearOfflineStore();
    clearSyncPolicy();
  });

  it('stores, reads, expires, deletes, and atomically wipes records on sign-out/switch', async () => {
    expect(OFFLINE_BUCKETS).toHaveLength(9);
    await ensureOfflineOwner('uid-a');
    await putOfflineRecord('feed', 'home-1', { items: [1, 2, 3] }, { ownerUid: 'uid-a' });
    await putOfflineRecord(
      'drafts',
      'expired-1',
      { body: 'old' },
      { ownerUid: 'uid-a', ttlMs: 0 },
    );

    const hit = await getOfflineRecord<{ items: number[] }>('feed', 'home-1', 'uid-a');
    expect(hit).toEqual({ items: [1, 2, 3] });
    expect(await getOfflineRecord('drafts', 'expired-1', 'uid-a')).toBeNull();

    const summary = await summarizeOfflineStorage();
    expect(summary.totalRecords).toBe(1);
    expect(summary.totalBytes).toBeGreaterThan(0);
    expect(summary.byBucket.feed).toBe(1);

    await deleteOfflineRecord('feed', 'home-1', 'uid-a');
    expect(await getOfflineRecord('feed', 'home-1', 'uid-a')).toBeNull();

    await putOfflineRecord('bookmarks', 'post-9', { id: 'post-9' }, { ownerUid: 'uid-a' });
    await ensureOfflineOwner('uid-b');
    expect(await getOfflineRecord('bookmarks', 'post-9', 'uid-a')).toBeNull();
  });

  it('evaluates sync policy modes, clamping, and network hints accurately', () => {
    expect(readSyncPolicy()).toEqual(DEFAULT_SYNC_POLICY);
    expect(clampPrefetchCount(3)).toBe(10);
    expect(clampPrefetchCount(999)).toBe(100);
    expect(clampPrefetchCount(47)).toBe(45);

    const updated = saveSyncPolicy({ mode: 'any-network', prefetchCount: 60 });
    expect(updated.mode).toBe('any-network');
    expect(updated.prefetchCount).toBe(60);

    expect(shouldAutoSync({ mode: 'manual', prefetchCount: 30, lastSyncedAt: null })).toBe(false);
    expect(
      shouldAutoSync(
        { mode: 'wifi-only', prefetchCount: 30, lastSyncedAt: null },
        { onLine: true, connection: { type: 'cellular' } },
      ),
    ).toBe(false);
    expect(
      shouldAutoSync(
        { mode: 'wifi-only', prefetchCount: 30, lastSyncedAt: null },
        { onLine: true, connection: { saveData: true } },
      ),
    ).toBe(false);
    expect(
      shouldAutoSync(
        { mode: 'wifi-only', prefetchCount: 30, lastSyncedAt: null },
        { onLine: true, connection: { type: 'wifi' } },
      ),
    ).toBe(true);
    expect(
      shouldAutoSync(
        { mode: 'any-network', prefetchCount: 30, lastSyncedAt: null },
        { onLine: false },
      ),
    ).toBe(false);

    expect(formatStorageBytes(0)).toBe('0 B');
    expect(formatStorageBytes(2048)).toBe('2.0 KB');
  });

  it('never introduces forbidden legacy PWA files guarded by audit.mjs G-01..G-03', () => {
    const forbidden = [
      'main-site/src/components/OfflineBanner.tsx',
      'main-site/src/routes/OfflinePage.tsx',
      'main-site/src/lib/pwa.ts',
      'main-site/src/lib/media/image-strategy.ts',
      'main-site/src/lib/cache-policy.ts',
      'main-site/src/components/media/PictureHealthCard.tsx',
    ];
    for (const rel of forbidden) {
      expect(existsSync(resolve(REPO_ROOT, rel))).toBe(false);
    }
  });
});

describe('R10 World-Class SEO Structured Data & Edge Coverage', () => {
  it('builds valid pruned CollectionPage, SpecialAnnouncement, FAQPage, and Store JSON-LD', () => {
    const collection = buildCollectionPageJsonLd({
      name: 'Official Notices',
      description: 'Verified notices from BSDC.',
      path: '/notices',
      items: [{ name: 'Notice 1', path: '/notices/BSDC-1' }],
    });
    expect(collection['@type']).toBe('CollectionPage');

    const notice = buildNoticeAnnouncementJsonLd({
      name: 'Maintenance window',
      text: 'Scheduled database maintenance.',
      code: 'NTC-2026-01',
      datePosted: '2026-12-07T00:00:00Z',
      path: '/notices',
    });
    expect(notice['@type']).toBe('SpecialAnnouncement');
    expect(notice['identifier']).toBe('NTC-2026-01');

    const faq = buildFaqPageJsonLd(
      [{ question: 'Is BSDC free?', answer: 'Yes, free and bilingual.' }],
      '/about',
    );
    expect(faq['@type']).toBe('FAQPage');

    const store = buildVendorStoreJsonLd({
      name: 'Dhaka Dev Studio',
      slug: 'dhaka-dev-studio',
      city: 'Dhaka',
      ratingValue: 4.85,
      reviewCount: 22,
    });
    expect(store['@type']).toBe('Store');
    expect(store['aggregateRating']).toMatchObject({ ratingValue: 4.85, reviewCount: 22 });
  });

  it('enriches Article JSON-LD with wordCount, timeRequired, isAccessibleForFree, and speakable', () => {
    const sample = {
      id: 'p1',
      slug: 'emerald-engine',
      kind: 'article',
      title: 'Building Spatial Emerald 2.0',
      excerpt: 'Architecture notes.',
      body: 'word '.repeat(440),
      tags: ['react', 'performance'],
      language: 'en',
      coverUrl: 'https://i.ibb.co/demo/cover.webp',
      media: [],
      likes: 12,
      comments: 3,
      createdAt: '2026-12-01T00:00:00Z',
      publishedAt: '2026-12-01T00:00:00Z',
      editedAt: null,
      author: { username: 'rizwan', displayName: 'Rizwan' },
    } as unknown as Post;
    const ld = buildPostJsonLd(sample);
    expect(ld['@type']).toBe('Article');
    expect(ld['wordCount']).toBe(440);
    expect(ld['timeRequired']).toBe('PT2M');
    expect(ld['isAccessibleForFree']).toBe(true);
    expect(ld['speakable']).toBeDefined();
  });

  it('covers vendor, group channel, notices, news, and cert routes in _middleware.ts', () => {
    const middleware = readFileSync(
      resolve(REPO_ROOT, 'main-site/functions/_middleware.ts'),
      'utf8',
    );
    expect(middleware).toContain('marketplace\\/vendor');
    expect(middleware).toContain('g\\/[^/]+\\/c');
    expect(middleware).toContain('notices');
    expect(middleware).toContain('news');
  });
});

describe('R10 Android PLAY-01 & /api/app/version', () => {
  it('returns valid version manifest honoring env overrides', async () => {
    const response = getAppVersion({
      request: new Request('https://www.bsdc.info.bd/api/app/version', {
        headers: { origin: 'https://www.bsdc.info.bd' },
      }),
      env: {
        ANDROID_MIN_VERSION_CODE: '1000001',
        ANDROID_LATEST_VERSION_CODE: '1000005',
        ANDROID_LATEST_VERSION_NAME: '1.0.5',
        WEB_APP_VERSION: '2026.10.1',
      },
    });
    expect(response.status).toBe(200);
    const json = (await response.json()) as {
      ok: boolean;
      android: { minSupportedVersionCode: number; latestVersionCode: number; latestVersionName: string };
      web: { version: string };
    };
    expect(json.ok).toBe(true);
    expect(json.android.minSupportedVersionCode).toBe(1000001);
    expect(json.android.latestVersionCode).toBe(1000005);
    expect(json.android.latestVersionName).toBe('1.0.5');
    expect(json.web.version).toBe('2026.10.1');
  });

  it('hardens Android build.gradle.kts version resolver and proguard-rules.pro', () => {
    const gradle = readFileSync(
      resolve(REPO_ROOT, 'android-app/app/build.gradle.kts'),
      'utf8',
    );
    const proguard = readFileSync(
      resolve(REPO_ROOT, 'android-app/app/proguard-rules.pro'),
      'utf8',
    );
    expect(gradle).toContain('ANDROID_VERSION_CODE');
    expect(gradle).toContain('ANDROID_VERSION_TAG');
    expect(gradle).toContain('GITHUB_RUN_NUMBER');
    expect(gradle).not.toContain('return 1 to "1.0.0"');
    expect(proguard).toContain('androidx.room.RoomDatabase');
    expect(proguard).toContain('org.osmdroid.**');
    expect(proguard).toContain('bd.info.bsdc.app.feature.staff.**');
    expect(proguard).toContain('android.graphics.RuntimeShader');
    expect(proguard).toContain('com.google.firebase.messaging.**');
  });
});
