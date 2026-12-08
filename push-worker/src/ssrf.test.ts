import { describe, expect, it, vi } from 'vitest';
import { endpointAudience, isAllowedPushEndpoint } from './crypto';
import { deliver } from './deliver';

const DUMMY_KEYS = {
  publicKey:
    'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuB_test_public_key_value',
  privateKey: 'test-private-key',
  subject: 'mailto:security@bsdc.info.bd',
};

describe('SEC-01: push-worker SSRF endpoint allowlist', () => {
  it('accepts official browser push service endpoints', () => {
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com/fcm/send/token-123456')).toBe(true);
    expect(
      isAllowedPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/token-123456'),
    ).toBe(true);
    expect(isAllowedPushEndpoint('https://web.push.apple.com/Qtoken1234567890')).toBe(true);
    expect(isAllowedPushEndpoint('https://db5p.notify.windows.com/w/?token=abc123456')).toBe(true);
    expect(endpointAudience('https://fcm.googleapis.com/fcm/send/token-123456')).toBe(
      'https://fcm.googleapis.com',
    );
  });

  it('blocks arbitrary hosts, metadata IPs, ports, credentials, and HTTP before calling fetch', async () => {
    const fetcher = vi.fn<typeof fetch>();
    for (const bad of [
      'https://evil.example.com/webhook/1234567890',
      'https://169.254.169.254/latest/meta-data/',
      'https://fcm.googleapis.com:8443/fcm/send/token-123456',
      'https://user:pass@fcm.googleapis.com/fcm/send/token-123456',
      'http://fcm.googleapis.com/fcm/send/token-123456',
      'https://fcm.googleapis.com.attacker.test/fcm/send/token-123456',
    ]) {
      expect(isAllowedPushEndpoint(bad), bad).toBe(false);
      expect(endpointAudience(bad), bad).toBeNull();
      const outcome = await deliver({
        target: { endpoint: bad, p256dh: '', auth: '' },
        keys: DUMMY_KEYS,
        fetcher,
      });
      expect(outcome).toBe('invalid');
    }
    expect(fetcher).not.toHaveBeenCalled();
  });
});
