/**
 * The generated Kotlin, and the table it is generated from.
 *
 * The failure this file exists to prevent has no error message anywhere: the Worker sends
 * `android.notification.channel_id = "dispatch"`, the phone never created a channel with
 * that id, FCM accepts the message, Android discards it, and every log on both sides says
 * the notification was delivered. It is the worst class of bug — silent, and it looks like
 * the network.
 *
 * So the Kotlin is checked twice: `gen-android-channels.mjs --check` in `npm run lint`
 * proves it is not stale, and the tests below prove the file it produces actually carries
 * the values the Worker sends.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { NOTIFICATION_TYPES } from '@undal/shared-types';
import {
  CHANNELS,
  CHANNEL_FOR_TYPE,
  LOOP_CEILING_MS,
} from '../../../packages/shared-edge/src/fcm-channels.js';

// Resolved from this file, not `process.cwd()`: CI's working directory is the workspace.
const KOTLIN = join(
  fileURLToPath(new URL('../../../', import.meta.url)),
  'android',
  'core',
  'src',
  'main',
  'kotlin',
  'bd',
  'info',
  'undal',
  'app',
  'core',
  'NotificationChannels.kt',
);

const source = readFileSync(KOTLIN, 'utf8');

describe('the generated channel constants', () => {
  it('declares every channel id the Worker can send', () => {
    for (const channel of Object.values(CHANNELS)) {
      expect(source).toContain(`const val ${channel.id.toUpperCase()} = "${channel.id}"`);
    }
  });

  it('carries the loop ceiling, so the phone can stop itself without a message', () => {
    expect(source).toContain(`const val LOOP_CEILING_MS: Long = ${LOOP_CEILING_MS}L`);
  });

  it('maps all thirteen types, one line each', () => {
    const from = source.indexOf('private val byType');
    const mapping = source.slice(from, source.indexOf('\n    )', from));
    const lines = mapping.split('\n').filter((line) => line.includes(' to '));
    expect(lines).toHaveLength(NOTIFICATION_TYPES.length);
    for (const type of NOTIFICATION_TYPES) {
      expect(mapping).toContain(`"${type}" to ${CHANNEL_FOR_TYPE[type].toUpperCase()}`);
    }
  });

  it('keeps the Bangla channel names, which is what the rider reads in Settings', () => {
    for (const channel of Object.values(CHANNELS)) {
      expect(source).toContain(channel.nameBn);
    }
  });

  it('warns at the top that it is generated, and where from', () => {
    const head = source.split('object NotificationChannels')[0] ?? '';
    expect(head).toContain('GENERATED FILE');
    expect(head).toContain('gen-android-channels.mjs');
    expect(head).toContain('npm run lint');
  });

  it('keeps the importance values the platform table declares', () => {
    for (const channel of Object.values(CHANNELS)) {
      // Anchored on the channel's own block so a shared `importance = 3` cannot pass by
      // matching some other channel's line.
      const start = source.indexOf(`val ${channel.id} = Channel(`);
      expect(start, channel.id).toBeGreaterThan(-1);
      const block = source.slice(start, source.indexOf('    )', start));
      expect(block).toContain(`importance = ${channel.importance},`);
      expect(block).toContain(`loop = ${channel.loop},`);
      expect(block).toContain(`sound = ${channel.sound},`);
    }
  });

  it('has a fallback for an unknown type that is quieter than dispatch', () => {
    // A notification the client does not recognise must not land in the loudest channel:
    // that is how a phone starts screaming at 3 AM for a message nobody can explain.
    expect(source).toContain('?: order_updates');
  });
});
