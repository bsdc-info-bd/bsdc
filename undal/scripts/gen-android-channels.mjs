#!/usr/bin/env node
/**
 * Generate the Android channel constants from the one table that defines them.
 *
 * The channel table lives in `packages/shared-edge/src/fcm-channels.ts`, because the
 * Worker needs it to decide `android.notification.channel_id` and the client needs the
 * same values to create the channels at first launch. Two copies of a table like this is
 * how a message arrives on a channel the phone never created — which is not an error
 * either side can see: FCM accepts the send, Android silently drops the notification, and
 * the rider gets nothing while every log says "delivered".
 *
 * So the Kotlin is generated, committed, and checked:
 *
 *   node scripts/gen-android-channels.mjs           # rewrite the Kotlin file
 *   node scripts/gen-android-channels.mjs --check   # exit 1 if it is stale
 *
 * The `--check` form runs in `npm run lint`, which means a table edit that forgets the
 * client is a red build in the same second, not a missing notification at 9 PM.
 *
 * The file is parsed rather than imported: importing would pull the package through the
 * TypeScript loader, and this script has to work in a bare `node` before any build step.
 * The parse is deliberately strict — it fails loudly if the shape it expects is gone,
 * rather than emitting an empty file.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const SOURCE = join(ROOT, 'packages', 'shared-edge', 'src', 'fcm-channels.ts');
const TARGET = join(
  ROOT,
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

/** A channel as the table declares it. */
class Channel {
  constructor(fields) {
    Object.assign(this, fields);
  }
}

/**
 * Pull the channel block and the type→channel map out of the TypeScript source.
 *
 * Two regexes over a known shape, with an assertion on each. A structural parse would be
 * better; a parser dependency for forty lines of generated output would not be.
 */
/**
 * A number the source writes by name, resolved to its literal.
 *
 * `fcm-channels.ts` writes `loopCeilingMs: LOOP_CEILING_MS` for the one channel that loops,
 * because the constant is also what the sender reads. The generator used to `Number()` the
 * token, which produced `NaNL` — a Kotlin that does not compile, in a file whose whole job is
 * to be generated correctly. Two spellings, one resolution: a literal, or a `const` in the same
 * file.
 */
function resolveNumber(raw, text, where) {
  const token = raw.trim();
  if (/^[0-9][0-9_]*$/.test(token)) return Number(token.replace(/_/g, ''));
  const declared = new RegExp(
    `export const ${token} = (?<value>[0-9][0-9_]*);`,
  ).exec(text);
  if (declared === null) {
    throw new Error(`${where} is ${token}, which is neither a number nor a const in the source`);
  }
  return Number(declared.groups.value.replace(/_/g, ''));
}

function readTable(text) {
  const block = /export const CHANNELS[^{]*\{(?<body>[\s\S]*?)\n\};/.exec(text);
  if (block?.groups?.body === undefined) {
    throw new Error('CHANNELS not found in ' + relative(ROOT, SOURCE) + ' — the shape changed');
  }
  const channels = [];
  const entryPattern =
    /\n  (?<key>\w+): \{\n(?<fields>[\s\S]*?)\n  \},/g;
  for (const match of block.groups.body.matchAll(entryPattern)) {
    const fields = match.groups.fields;
    const field = (name) => {
      const found = new RegExp(`\\b${name}: (?<value>[^,\\n]+),`).exec(fields);
      if (found === null) throw new Error(`channel ${match.groups.key} has no ${name}`);
      return found.groups.value.trim();
    };
    const vibration = /\bvibrationPatternMs: \[(?<list>[^\]]*)\]/.exec(fields);
    channels.push(
      new Channel({
        key: match.groups.key,
        id: field('id').replace(/^'|'$/g, ''),
        nameBn: field('nameBn').replace(/^'|'$/g, ''),
        nameEn: field('nameEn').replace(/^'|'$/g, ''),
        descriptionBn: field('descriptionBn').replace(/^'|'$/g, ''),
        importance: Number(field('importance')),
        sound: field('sound') === 'true',
        loop: field('loop') === 'true',
        loopCeilingMs: resolveNumber(
          field('loopCeilingMs'),
          text,
          `channel ${match.groups.key}'s loopCeilingMs`,
        ),
        vibration: (vibration?.groups?.list ?? '')
          .split(',')
          .map((part) => part.trim())
          .filter((part) => part.length > 0),
      }),
    );
  }
  if (channels.length !== 4) {
    throw new Error(`expected 4 channels, parsed ${channels.length} — the shape changed`);
  }

  const map = /\n  (?<type>\w+): '(?<channel>\w+)',/g;
  const mapBlock = /export const CHANNEL_FOR_TYPE[^{]*\{(?<body>[\s\S]*?)\n\};/.exec(text);
  if (mapBlock?.groups?.body === undefined) {
    throw new Error('CHANNEL_FOR_TYPE not found — the shape changed');
  }
  const assignments = [...mapBlock.groups.body.matchAll(map)].map((m) => ({
    type: m.groups.type,
    channel: m.groups.channel,
  }));
  if (assignments.length !== 13) {
    throw new Error(`expected 13 notification types, parsed ${assignments.length}`);
  }

  const ceiling = /\nexport const LOOP_CEILING_MS = (?<value>[\d_]+);/.exec(text);
  if (ceiling?.groups?.value === undefined) {
    throw new Error('LOOP_CEILING_MS not found');
  }

  return {
    channels,
    assignments,
    loopCeilingMs: resolveNumber(ceiling.groups.value, text, 'LOOP_CEILING_MS'),
  };
}

/** Kotlin string literal. The Bangla is emitted verbatim; the file is UTF-8. */
const str = (value) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

function render({ channels, assignments, loopCeilingMs }) {
  const lines = [];
  lines.push('/**');
  lines.push(' * GENERATED FILE — do not edit.');
  lines.push(' *');
  lines.push(' * Written by `undal/scripts/gen-android-channels.mjs` from');
  lines.push(' * `packages/shared-edge/src/fcm-channels.ts`. `npm run lint` fails if this file is');
  lines.push(' * stale, because a notification posted to a channel the phone never created is');
  lines.push(' * dropped by Android with no error on either side of the wire.');
  lines.push(' *');
  lines.push(' * Every channel here must be created at first launch, before the first sign-in, so');
  lines.push(' * that a message arriving during onboarding still lands somewhere visible.');
  lines.push(' */');
  lines.push('package bd.info.undal.app.core');
  lines.push('');
  lines.push('object NotificationChannels {');
  lines.push('    /** The longest a looping channel may sound, with no network involved. */');
  lines.push(`    const val LOOP_CEILING_MS: Long = ${loopCeilingMs}L`);
  lines.push('');
  for (const channel of channels) {
    const upper = channel.key.replace(/([A-Z])/g, '_$1').toUpperCase();
    lines.push(`    const val ${upper} = ${str(channel.id)}`);
  }
  lines.push('');
  for (const channel of channels) {
    const upper = channel.key.replace(/([A-Z])/g, '_$1').toUpperCase();
    lines.push(`    val ${channel.key} = Channel(`);
    lines.push(`        id = ${upper},`);
    lines.push(`        nameBn = ${str(channel.nameBn)},`);
    lines.push(`        nameEn = ${str(channel.nameEn)},`);
    lines.push(`        descriptionBn = ${str(channel.descriptionBn)},`);
    lines.push(`        importance = ${channel.importance},`);
    lines.push(`        sound = ${channel.sound},`);
    lines.push(`        loop = ${channel.loop},`);
    lines.push(`        loopCeilingMs = ${channel.loopCeilingMs}L,`);
    const pattern = channel.vibration.length === 0 ? 'emptyList()' : `listOf(${channel.vibration.map((v) => `${v}L`).join(', ')})`;
    lines.push(`        vibrationPatternMs = ${pattern},`);
    lines.push('    )');
    lines.push('');
  }
  lines.push('    val all: List<Channel> = listOf(' + channels.map((c) => c.key).join(', ') + ')');
  lines.push('');
  lines.push('    /** Type string → channel id. Mirrors `CHANNEL_FOR_TYPE`; the same 13 entries. */');
  lines.push('    private val byType: Map<String, String> = mapOf(');
  for (const assignment of assignments) {
    lines.push(`        ${str(assignment.type)} to ${assignment.channel.replace(/([A-Z])/g, '_$1').toUpperCase()},`);
  }
  lines.push('    )');
  lines.push('');
  lines.push('    /**');
  lines.push('     * The channel for a message. An unknown type falls back to `order_updates`');
  lines.push('     * rather than throwing: a notification the client does not recognise is still');
  lines.push('     * something the user asked to be told about, and dropping it would be worse than');
  lines.push('     * putting it in the quiet channel.');
  lines.push('     */');
  lines.push('    fun forType(type: String): Channel =');
  lines.push('        all.firstOrNull { it.id == byType[type] } ?: order_updates');
  lines.push('}');
  lines.push('');
  lines.push('/** One Android notification channel, as declared in the platform table. */');
  lines.push('data class Channel(');
  lines.push('    val id: String,');
  lines.push('    val nameBn: String,');
  lines.push('    val nameEn: String,');
  lines.push('    val descriptionBn: String,');
  lines.push('    /** Android importance, 2..5. 5 is a head-up banner. */');
  lines.push('    val importance: Int,');
  lines.push('    val sound: Boolean,');
  lines.push('    val loop: Boolean,');
  lines.push('    val loopCeilingMs: Long,');
  lines.push('    val vibrationPatternMs: List<Long>,');
  lines.push(')');
  lines.push('');
  return lines.join('\n');
}

const { channels, assignments, loopCeilingMs } = readTable(readFileSync(SOURCE, 'utf8'));
const output = render({ channels, assignments, loopCeilingMs });
const check = process.argv.includes('--check');

if (check) {
  const existing = (() => {
    try {
      return readFileSync(TARGET, 'utf8');
    } catch {
      return '';
    }
  })();
  if (existing !== output) {
    console.error(
      `✗ ${relative(ROOT, TARGET)} is stale — run \`node scripts/gen-android-channels.mjs\`.\n` +
        '  A channel the phone does not know about is a notification Android silently drops.',
    );
    process.exit(1);
  }
  console.log(`✓ NotificationChannels.kt matches the platform table (${channels.length} channels, ${assignments.length} types)`);
} else {
  writeFileSync(TARGET, output);
  console.log(
    `✓ wrote ${relative(ROOT, TARGET)} — ${channels.length} channels, ${assignments.length} types`,
  );
}
