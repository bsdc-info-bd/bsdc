import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  APP_LINK_ORIGINS,
  extractFingerprints,
  hasExpectedAssetLinksStatement,
  verifyDeployedAssetLinks,
} from './verify-release-apk.mjs';

const fingerprint = 'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99';
const statement = {
  relation: ['delegate_permission/common.handle_all_urls'],
  target: {
    namespace: 'android_app',
    package_name: 'bd.info.bsdc.app',
    sha256_cert_fingerprints: [fingerprint],
  },
};

const sha1Hex = '11223344556677889900AABBCCDDEEFF00112233';
const sha256Hex = 'AABBCCDDEEFF00112233445566778899AABBCCDDEEFF00112233445566778899';
const toColonPairs = (hex) => hex.match(/.{2}/g).join(':');

test('extracts and normalizes SHA-1 and SHA-256 from apksigner output', () => {
  const fingerprints = extractFingerprints(
    `Signer #1 certificate SHA-256 digest: ${toColonPairs(sha256Hex)}\n` +
      `Signer #1 certificate SHA-1 digest: ${toColonPairs(sha1Hex)}\n`,
  );
  assert.deepEqual(fingerprints, {
    sha1: toColonPairs(sha1Hex),
    sha256: toColonPairs(sha256Hex),
  });
});

test('uses keytool fallback and rejects fingerprints with incorrect lengths', () => {
  assert.deepEqual(extractFingerprints('', `SHA256: ${sha256Hex}\nSHA1: ${sha1Hex}`), {
    sha1: toColonPairs(sha1Hex),
    sha256: toColonPairs(sha256Hex),
  });
  assert.deepEqual(extractFingerprints('SHA-256 digest: ABCD\nSHA-1 digest: 1234'), {
    sha1: '',
    sha256: '',
  });
});

test('release verifier covers every separately auto-verified manifest host', () => {
  const manifest = readFileSync(new URL('../app/src/main/AndroidManifest.xml', import.meta.url), 'utf8');
  const manifestHosts = [...manifest.matchAll(
    /<intent-filter\b(?=[^>]*android:autoVerify="true")[^>]*>([\s\S]*?)<\/intent-filter>/g,
  )]
    .flatMap(([, body]) => {
      const dataTags = [...body.matchAll(/<data\b[^>]*\/>/g)];
      assert.equal(dataTags.length, 1, 'each autoVerify filter must contain exactly one data element');
      const tag = dataTags[0][0];
      const scheme = tag.match(/android:scheme="([^"]+)"/)?.[1];
      const host = tag.match(/android:host="([^"]+)"/)?.[1];
      assert.equal(scheme, 'https', 'every autoVerify filter must claim HTTPS only');
      return host ? [host] : [];
    })
    .sort();
  const checkedHosts = APP_LINK_ORIGINS.map((origin) => new URL(origin).hostname).sort();
  assert.deepEqual(checkedHosts, manifestHosts);
});

test('accepts the package, relation, and release fingerprint statement', () => {
  assert.equal(hasExpectedAssetLinksStatement([statement], fingerprint), true);
  const additionalCertificate = '11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00';
  assert.equal(hasExpectedAssetLinksStatement([{
    ...statement,
    target: {
      ...statement.target,
      sha256_cert_fingerprints: [additionalCertificate, fingerprint],
    },
  }], fingerprint), true);
  assert.equal(hasExpectedAssetLinksStatement([{
    ...statement,
    target: { ...statement.target, sha256_cert_fingerprints: [additionalCertificate] },
  }], fingerprint), false);
  assert.equal(hasExpectedAssetLinksStatement([{
    ...statement,
    target: { ...statement.target, package_name: 'bd.info.other' },
  }], fingerprint), false);
  assert.equal(hasExpectedAssetLinksStatement([{
    ...statement,
    target: { ...statement.target, sha256_cert_fingerprints: [] },
  }], fingerprint), false);
  assert.equal(hasExpectedAssetLinksStatement([], fingerprint), false);
  assert.equal(hasExpectedAssetLinksStatement({}, fingerprint), false);
});

test('verifies all App Links origins without following redirects', async () => {
  const requested = [];
  const fetchStub = async (url, options) => {
    requested.push({ url, options });
    return new Response(JSON.stringify([statement]), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  await verifyDeployedAssetLinks(fingerprint, fetchStub);
  assert.equal(requested.length, 5);
  assert.ok(requested.every(({ url }) => url.endsWith('/.well-known/assetlinks.json')));
  assert.ok(requested.every(({ options }) => options.redirect === 'error'));
});

test('rejects non-2xx and malformed association responses', async () => {
  await assert.rejects(
    verifyDeployedAssetLinks(fingerprint, async () => new Response('unavailable', { status: 503 })),
    /returned HTTP 503/,
  );
  await assert.rejects(
    verifyDeployedAssetLinks(fingerprint, async () => new Response('{not-json', { status: 200 })),
    /is not valid JSON/,
  );
});

test('fails closed when fetch rejects a redirect', async () => {
  await assert.rejects(
    verifyDeployedAssetLinks(fingerprint, async () => {
      throw new Error('redirect mode error');
    }),
    /Could not fetch App Links association.*redirect mode error/,
  );
});

test('rejects an oversized association body before buffering it into JSON', async () => {
  const oversizedBody = 'x'.repeat(64 * 1024 + 1);
  const fetchStub = async () => new Response(oversizedBody, { status: 200 });
  await assert.rejects(
    verifyDeployedAssetLinks(fingerprint, fetchStub),
    /Could not read App Links association.*exceeded the 65536-byte safety limit/,
  );
});

test('fails closed when any App Links host omits the release certificate', async () => {
  let calls = 0;
  const fetchStub = async () => {
    calls += 1;
    return new Response(JSON.stringify(calls === 1 ? [statement] : []), { status: 200 });
  };
  await assert.rejects(
    verifyDeployedAssetLinks(fingerprint, fetchStub),
    /does not contain package bd\.info\.bsdc\.app/,
  );
  assert.equal(calls, 2);
});
