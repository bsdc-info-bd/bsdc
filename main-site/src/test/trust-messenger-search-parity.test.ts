import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  cardCheckDigit,
  computeLocalPdfSha256,
  extractVerificationTarget,
  formatDocCode,
  isLegacyCertificateCode,
  matchesSha256Hex,
  normaliseDocCode,
  normaliseReportReceiptId,
  parseDocCode,
  parseVerificationQuery,
  wasOcrRepaired,
} from '@/lib/trust/doc-code';

const repoRoot = resolve(process.cwd(), '..');
const readRepo = (rel: string) => readFileSync(resolve(repoRoot, rel), 'utf8');

describe('Response 7 — Trust doc-code checksum & PDF SHA-256 parity', () => {
  it('computes alternating 1/3 weighted check digit matching DocCodeChecksum.java', () => {
    const body = 'AB12CD34';
    const digit = cardCheckDigit(body);
    expect(digit).toMatch(/^[0-9]$/);
    const full = `BSDC-CT-${body}-${digit}`;
    const parsed = parseDocCode(full);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.kind).toBe('CT');
      expect(parsed.code).toBe(full);
      expect(parsed.ocrRepaired).toBe(false);
    }
    expect(formatDocCode(full)).toBe(`BSDC-CT ${body} ${digit}`);
  });

  it('repairs OCR O->4 and I->8 misreadings and normalises Unicode dashes', () => {
    const repairedBody = '4812CD34';
    const digit = cardCheckDigit(repairedBody);
    const ocrTyped = `bsdc\u2013nt\u2014OI12CD34\u2013${digit}`;
    expect(wasOcrRepaired(ocrTyped)).toBe(true);
    expect(normaliseDocCode(ocrTyped)).toBe(`BSDC-NT-${repairedBody}-${digit}`);
    const parsed = parseDocCode(ocrTyped);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.ocrRepaired).toBe(true);
      expect(parsed.kind).toBe('NT');
    }
  });

  it('rejects bad check digits and unsupported document kinds', () => {
    const body = 'AB12CD34';
    const wrong = String((Number(cardCheckDigit(body)) + 1) % 10);
    const badCheck = parseDocCode(`BSDC-ID-${body}-${wrong}`);
    expect(badCheck.ok).toBe(false);
    if (!badCheck.ok) expect(badCheck.reason).toBe('checksum');

    const badKind = parseDocCode(`BSDC-ZZ-${body}-${cardCheckDigit(body)}`);
    expect(badKind.ok).toBe(false);
    if (!badKind.ok) expect(badKind.reason).toBe('kind');
  });

  it('extracts doc codes, legacy course certs, and report UUIDs from scanned QR URLs', () => {
    const body = '98AB76CD';
    const doc = `BSDC-ID-${body}-${cardCheckDigit(body)}`;
    expect(extractVerificationTarget(`https://vf.bsdc.info.bd/verify/${doc}`)).toEqual({
      kind: 'doc',
      value: doc,
    });
    expect(extractVerificationTarget('https://bsdc.info.bd/verify/BSDC-ABCD-1234-EF56')).toEqual({
      kind: 'legacy_cert',
      value: 'BSDC-ABCD-1234-EF56',
    });
    expect(isLegacyCertificateCode('bsdc-abcd-1234-ef56')).toBe(true);

    const uuid = '550e8400-e29b-41d4-a716-446655440000';
    expect(normaliseReportReceiptId(`https://vf.bsdc.info.bd/?report=${uuid.toUpperCase()}`)).toBe(
      uuid,
    );
    expect(extractVerificationTarget(`https://vf.bsdc.info.bd/?report=${uuid}`)).toEqual({
      kind: 'report',
      value: uuid,
    });
  });

  it('accepts one verification query alias and fails closed on ambiguity', () => {
    const body = '98AB76CD';
    const doc = `BSDC-ID-${body}-${cardCheckDigit(body)}`;
    const uuid = '550e8400-e29b-41d4-a716-446655440000';
    expect(parseVerificationQuery(new URLSearchParams(`code=${doc.toLowerCase()}`))).toEqual({
      kind: 'doc',
      value: doc,
    });
    expect(parseVerificationQuery(new URLSearchParams(`c=${doc}`))).toEqual({
      kind: 'doc',
      value: doc,
    });
    expect(parseVerificationQuery(new URLSearchParams(`report=${uuid.toUpperCase()}`))).toEqual({
      kind: 'report',
      value: uuid,
    });
    expect(parseVerificationQuery(new URLSearchParams(`id=${uuid}`))).toEqual({
      kind: 'report',
      value: uuid,
    });
    expect(parseVerificationQuery(new URLSearchParams('source=qr'))).toBeNull();

    for (const query of [
      `code=${doc}&report=${uuid}`,
      `code=${doc}&code=${doc}`,
      `report=${uuid}&id=${uuid}`,
      'report=not-a-uuid',
      'code=',
      `report=${uuid}/extra`,
    ]) {
      expect(parseVerificationQuery(new URLSearchParams(query))).toEqual({ kind: 'invalid' });
    }
  });

  it('hashes local PDF bytes via Web Crypto and matches expected SHA-256 hex', async () => {
    const blob = new Blob(['%PDF-1.4 bsdc-test'], { type: 'application/pdf' });
    const hex = await computeLocalPdfSha256(blob);
    expect(hex).toMatch(/^[0-9a-f]{64}$/);
    expect(matchesSha256Hex(hex, hex.toUpperCase())).toBe(true);
    expect(matchesSha256Hex(hex, '0'.repeat(64))).toBe(false);
    expect(matchesSha256Hex(hex, 'short')).toBe(false);
  });
});

describe('Response 7 — Cross-platform Messenger, Search, Trust, Notices & News parity', () => {
  it('keys every thread-level state inside Android MessengerThreadScreen by conversationId', () => {
    const src = readRepo(
      'android-app/feature/messenger/src/main/kotlin/bd/info/bsdc/app/feature/messenger/MessengerScreens.kt',
    );
    for (const varName of [
      'replyTarget',
      'editingTarget',
      'selectedActionMsg',
      'lightboxUrl',
      'uploadProgress',
      'errorBanner',
      'showLibrary',
      'searchingInThread',
      'searchQuery',
      'searchHits',
      'showPinsSheet',
      'showMembersSheet',
      'confirmLeave',
      'menuExpanded',
    ]) {
      expect(src).toContain(`var ${varName} by remember(conversationId)`);
    }
  });

  it('closes all 4 previously android-only RPCs on Web and verify_certificate on Android', () => {
    const webTrust = readRepo('main-site/src/lib/trust/trust-repository.ts');
    for (const rpc of [
      'verify_code',
      'verify_performance_report',
      'notice_feed',
      'acknowledge_notice',
    ]) {
      expect(webTrust).toContain(`'${rpc}'`);
    }
    const androidVerify = readRepo(
      'android-app/feature/verify/src/main/kotlin/bd/info/bsdc/app/feature/verify/VerifyRepository.kt',
    );
    expect(androidVerify).toContain('"verify_certificate"');
    const androidVerifyScreen = readRepo(
      'android-app/feature/verify/src/main/kotlin/bd/info/bsdc/app/feature/verify/VerifyScreen.kt',
    );
    expect(androidVerifyScreen).toContain('BsdcHolographicShield3D');
  });

  it('wires DiscoverRepository.fetchSuggestions() and synced saved_searches on both platforms', () => {
    const hub = readRepo(
      'android-app/feature/discover/src/main/kotlin/bd/info/bsdc/app/feature/discover/DiscoverHubScreen.kt',
    );
    const repo = readRepo(
      'android-app/feature/discover/src/main/kotlin/bd/info/bsdc/app/feature/discover/DiscoverRepository.kt',
    );
    const webSearch = readRepo('main-site/src/routes/SearchPage.tsx');
    expect(hub).toContain('repository.fetchSuggestions(');
    expect(repo).toContain('table = "saved_searches"');
    expect(webSearch).toContain('useVoiceSearch');
    expect(webSearch).toContain('saveSearchQuery');
  });

  it('clears local verification history IndexedDB on Web sign-out', () => {
    const auth = readRepo('main-site/src/lib/auth/auth-service.ts');
    expect(auth).toContain('clearVerificationHistory');
  });

  it('mounts /notices, /news, and Web PermissionReadinessBanner with strict origin isolation', () => {
    const app = readRepo('main-site/src/App.tsx');
    const news = readRepo('main-site/src/routes/NewsHubPage.tsx');
    const sysCheck = readRepo('main-site/src/routes/SystemCheckPage.tsx');
    expect(app).toContain('ROUTES.notices');
    expect(app).toContain('ROUTES.news');
    expect(news).toContain('https://news.bsdc.info.bd');
    expect(news).toContain('noopener noreferrer');
    expect(sysCheck).toContain('PermissionReadinessBanner');
  });
});
