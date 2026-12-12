import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The Firebase policies in `firebase/` are the only thing standing between a
 * signed-in browser and another member's cached profile, and they are
 * hand-written in a language nothing else in this repository compiles. A client
 * change and a policy change can therefore disagree without any test noticing,
 * which is not hypothetical — it happened three times:
 *
 *   1. `coverUrl` was added to the profile document while the policy still
 *      listed the allowed keys without it. Firestore rejects a document holding
 *      a key outside `hasOnly([...])`, and the mirror write is fire-and-forget,
 *      so every profile save after that point failed silently.
 *   2. `presence/$uid` was made readable by its owner only, while
 *      `ProfilePage` reads *another* member's presence to draw the online dot.
 *      Deploying that policy would have broken the indicator on every profile.
 *   3. `verifiedUntil` joined the `Profile` type as read-only badge data, which
 *      widened `ProfileFields` past what the policy accepts.
 *
 * These checks read both sides of that boundary and compare them, so the policy
 * and the client can only change together.
 */

/** Walks up from the vitest working directory (`main-site`) to the repository. */
function repoRoot(): string {
  let dir = process.cwd();
  for (let hop = 0; hop < 4; hop += 1) {
    if (existsSync(join(dir, 'firebase', 'firestore.rules'))) return dir;
    dir = dirname(dir);
  }
  throw new Error(`firebase/firestore.rules is not at or above ${process.cwd()}`);
}

const root = repoRoot();
const read = (path: string) => readFileSync(join(root, path), 'utf8');

const rtdbRules = JSON.parse(read('firebase/database.rules.json')) as {
  rules: {
    '.read': boolean;
    '.write': boolean;
    presence: { $uid: Record<string, string | boolean | Record<string, boolean>> };
    typing: { $threadId: { '.read': boolean; $uid: Record<string, string | boolean> } };
    counters: { $scope: Record<string, string | boolean> };
  };
};
const firestoreRules = read('firebase/firestore.rules');
const firestoreBackend = read('main-site/src/lib/profile/firestore-backend.ts');
const supabaseBackend = read('main-site/src/lib/profile/supabase-backend.ts');
const presenceClient = read('main-site/src/lib/realtime/presence.ts');
const rtdbClient = read('main-site/src/lib/realtime/rtdb.ts');
const profilePage = read('main-site/src/routes/ProfilePage.tsx');

/**
 * The keys of a JS/TS object literal. Splitting is depth-aware, so the comma
 * inside `Record<string, unknown>` and the two colons of a ternary value are not
 * mistaken for separators. Shorthand (`uid,`) and keyed (`bio: draft.bio,`)
 * entries both yield their key.
 */
function objectKeys(block: string): string[] {
  const body = block.trim().replace(/^\{/, '').replace(/\}$/, '');
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of body) {
    if ('([{'.includes(char)) depth += 1;
    else if (')]}'.includes(char)) depth -= 1;
    if (char === ',' && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  if (current.trim() !== '') parts.push(current);
  return parts.flatMap((part) => {
    const key = part.trim().match(/^([A-Za-z][A-Za-z0-9_]*)\s*[:,]?/)?.[1];
    return key ? [key] : [];
  });
}

/** The first balanced `{...}` at or after `anchor`. None of these blocks contain a brace inside a string. */
function firstObjectBlock(source: string, anchor: string | RegExp): string {
  const at =
    typeof anchor === 'string' ? source.indexOf(anchor) : (source.match(anchor)?.index ?? -1);
  expect(at, `anchor not found: ${String(anchor)}`).toBeGreaterThan(-1);
  const open = source.indexOf('{', at);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    else if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(open, index + 1);
    }
  }
  throw new Error(`unbalanced object literal after ${anchor}`);
}

/** Every single-quoted entry in a slice, in order. */
function quotedEntries(text: string): string[] {
  return [...text.matchAll(/'([^']+)'/g)].flatMap((match) => {
    const value = match[1];
    return value === undefined ? [] : [value];
  });
}

/** The quoted entries of the first string array after `anchor`. */
function firstStringArray(source: string, anchor: string): string[] {
  const at = source.indexOf(anchor);
  expect(at, `anchor not found: ${anchor}`).toBeGreaterThan(-1);
  const open = source.indexOf('[', at);
  const end = source.indexOf(']', open);
  expect(end).toBeGreaterThan(open);
  return quotedEntries(source.slice(open, end));
}

/** The keys a Firestore rules validator accepts, from its `hasOnly([...])` list. */
function validatorKeys(name: string): string[] {
  const start = firestoreRules.indexOf(`function ${name}(data, uid) {`);
  expect(start, `rules function not found: ${name}`).toBeGreaterThan(-1);
  const hasOnly = firestoreRules.indexOf('hasOnly([', start);
  expect(hasOnly, `hasOnly list not found in ${name}`).toBeGreaterThan(-1);
  const end = firestoreRules.indexOf('])', hasOnly);
  expect(end).toBeGreaterThan(hasOnly);
  return quotedEntries(firestoreRules.slice(hasOnly, end));
}

/** One `match` block from the Firestore rules, up to its own closing brace. */
function matchBlock(path: string): string {
  const start = firestoreRules.indexOf(`match ${path} {`);
  expect(start, `match block not found: ${path}`).toBeGreaterThan(-1);
  const end = firestoreRules.indexOf('\n    }', start);
  expect(end).toBeGreaterThan(start);
  return firestoreRules.slice(start, end);
}

function sourceFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...sourceFiles(full));
    else if (/\.tsx?$/.test(entry.name)) found.push(full);
  }
  return found;
}

const presence = rtdbRules.rules.presence.$uid;
const completedProfileKeys = validatorKeys('completedProfile');
const bootstrapProfileKeys = validatorKeys('bootstrapProfile');
const savedProfileKeys = objectKeys(
  firstObjectBlock(firestoreBackend, /transaction\.set\(\s*profileRef,\s*/),
);
const usernameClaimKeys = objectKeys(
  firstObjectBlock(firestoreBackend, /transaction\.set\(\s*usernameRef,\s*/),
);
const bootstrapWriteKeys = objectKeys(firstObjectBlock(firestoreBackend, 'await setDoc(ref, {'));
const partialUpdateKeys = firstStringArray(firestoreBackend, 'const PARTIAL_UPDATE_KEYS = [');

describe('the policies that are deployed are the policies that are written', () => {
  it('deploys both files this repository keeps', () => {
    const config = JSON.parse(read('firebase.json')) as {
      firestore?: { rules?: string };
      database?: { rules?: string };
    };
    expect(config.firestore?.rules).toBe('firebase/firestore.rules');
    expect(config.database?.rules).toBe('firebase/database.rules.json');
  });

  it('deploys each target on its own, so one refusal cannot ship nothing', () => {
    const workflow = read('.github/workflows/firebase-rules.yml');
    // One deploy invocation per target. Listing both in a single `--only`
    // validates every target before uploading any of them, so a single missing
    // role left both stores undeployed while looking like one failure.
    const invocations = [
      ...workflow.matchAll(
        /firebase-tools@[\d.]+ deploy[\s\S]*?--only ([\w:,]+) --project bsdc-bd/g,
      ),
    ].map((match) => match[1]);
    expect(invocations).toEqual(['database', 'firestore:rules']);
    expect(workflow).toContain('continue-on-error: true');
    // Failing one target must still fail the job: nothing here may be skipped
    // quietly while the repository and production enforce different documents.
    expect(workflow).toContain('Firebase policies are not fully deployed');
    // A refusal is an IAM problem on the deploy identity, so the report has to
    // name the role that is missing rather than only the exit code.
    expect(workflow).toContain('roles/firebaserules.admin');
    expect(workflow).toContain('roles/firebasedatabase.admin');
  });
});

describe('Realtime Database policy and the presence client', () => {
  it("lets a signed-in member read another member's presence, which is what the profile page draws", () => {
    expect(presence['.read']).toBe('auth != null');
    // The reader that makes the open read necessary: a profile is viewed by
    // somebody other than its owner.
    expect(profilePage).toMatch(/usePresence\(/);
    expect(presenceClient).toContain('RTDB_PATHS.presence(uid)');
  });

  it('keeps presence self-written, validated, and closed to invented children', () => {
    expect(presence['.write']).toContain('auth.uid === $uid');
    expect(presence['.validate']).toContain("hasChildren(['state', 'changedAt'])");
    expect((presence.$other as Record<string, boolean>)['.validate']).toBe(false);
    expect(rtdbRules.rules['.read']).toBe(false);
    expect(rtdbRules.rules['.write']).toBe(false);
  });

  it('has a rule for every key a presence write sends', () => {
    const written = new Set([
      ...objectKeys(firstObjectBlock(presenceClient, 'set(presenceRef, {')),
      ...objectKeys(firstObjectBlock(presenceClient, '.set({ state:')),
    ]);
    expect(written.size).toBeGreaterThan(0);
    const ruled = new Set(Object.keys(presence).filter((key) => !key.startsWith('.')));
    // `$other` rejects validation for anything unruled, so an unlisted key
    // would fail the whole write — the coverUrl bug in Realtime Database form.
    expect([...written].filter((key) => !ruled.has(key))).toEqual([]);
  });

  it('reports a refused presence read as offline instead of throwing it', () => {
    // A signed-out visitor is denied by design. Without a cancel callback the
    // SDK raises an uncaught permission_denied on every anonymous profile view.
    expect(presenceClient).toMatch(/onValue\(\s*presenceRef,[\s\S]*?reportOffline,\s*\)/);
  });

  it('has no reader for the paths the policy keeps closed', () => {
    expect(rtdbRules.rules.typing.$threadId['.read']).toBe(false);
    expect(rtdbRules.rules.counters.$scope['.read']).toBe('auth != null');
    expect(rtdbRules.rules.counters.$scope['.write']).toBe(false);

    const closed = ['RTDB_PATHS.typing(', 'RTDB_PATHS.counter(', 'RTDB_PATHS.presenceRoot('];
    const readers = sourceFiles(join(root, 'main-site', 'src'))
      .map((file) => relative(root, file))
      .filter((file) => !file.endsWith('src/lib/realtime/rtdb.ts'))
      .filter((file) => !file.endsWith('firebase-rules-parity.test.ts'))
      .filter((file) => closed.some((path) => read(file).includes(path)));
    // Typing indicators travel over Supabase Realtime broadcast channels, so
    // these paths are defined for shape only. A reader added here would be
    // denied by the policy above and must widen it in the same change.
    expect(readers).toEqual([]);
  });
});

describe('Firestore policy and the profile client', () => {
  it("no longer lets an anonymous visitor read every member's profile cache", () => {
    const users = matchBlock('/users/{uid}');
    expect(users).not.toContain('allow read: if true');
    expect(users).toContain('allow read: if isSelf(uid) || isStaff()');
    expect(users).toContain('allow delete: if isStaff()');
  });

  it('accepts every key the completed profile write sends', () => {
    expect(savedProfileKeys).toContain('coverUrl');
    expect(savedProfileKeys.filter((key) => !completedProfileKeys.includes(key))).toEqual([]);
  });

  it('accepts every key the username claim write sends', () => {
    // The same transaction also claims `usernames/{username}`, whose policy is a
    // second key list that has to keep agreeing with the client.
    const usernames = matchBlock('/usernames/{username}');
    const allowed = [
      ...new Set(
        [...usernames.matchAll(/hasOnly\(\[([\s\S]*?)\]\)/g)].flatMap((match) =>
          quotedEntries(match[1] ?? ''),
        ),
      ),
    ];
    expect(allowed).toEqual(['uid', 'updatedAt']);
    expect(usernameClaimKeys.length).toBeGreaterThan(0);
    expect(usernameClaimKeys.filter((key) => !allowed.includes(key))).toEqual([]);
  });

  it('accepts every key the first-sign-in bootstrap write sends', () => {
    expect(bootstrapWriteKeys.length).toBeGreaterThan(0);
    expect(bootstrapWriteKeys.filter((key) => !bootstrapProfileKeys.includes(key))).toEqual([]);
  });

  it('lets both backends update the same fields, and only fields the policy accepts', () => {
    // The Supabase half maps camelCase fields onto granted columns one by one.
    const mapped = [
      ...new Set(
        [...supabaseBackend.matchAll(/if \(fields\.([A-Za-z][A-Za-z0-9_]*) !== undefined\)/g)].map(
          (match) => match[1],
        ),
      ),
    ];
    expect(mapped.length).toBeGreaterThan(0);
    expect([...partialUpdateKeys].sort()).toEqual([...mapped].sort());
    expect(partialUpdateKeys.filter((key) => !completedProfileKeys.includes(key))).toEqual([]);
  });

  it('never writes the badge cover it is only allowed to read', () => {
    // `verifiedUntil` is set by `badge_admin_decide_application` alone; the
    // Postgres column is outside the member INSERT/UPDATE grants and the
    // Firestore document is outside `hasOnly([...])`. A client write would fail
    // on both backends, so it must not be attempted on either.
    expect(partialUpdateKeys).not.toContain('verifiedUntil');
    expect(savedProfileKeys).not.toContain('verifiedUntil');
    expect(supabaseBackend).not.toContain('update.verified_until');
    expect(supabaseBackend).toContain('verifiedUntil: row.verified_until');
  });

  it('denies everything the policy does not name', () => {
    expect(matchBlock('/{document=**}')).toContain('allow read, write: if false');
    expect(matchBlock('/devices/{uid}/tokens/{tokenId}')).toContain(
      'allow read, write: if isSelf(uid)',
    );
    expect(rtdbClient).toContain('presence: (uid: string) => `presence/${uid}`');
  });
});
