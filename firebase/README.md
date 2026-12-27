# Firebase configuration

Two projects are in use:

| Project       | Used by                         | Purpose                                                                         |
| ------------- | ------------------------------- | ------------------------------------------------------------------------------- |
| `bsdc-bd`     | main-site, android-app, vf-site | Authentication, Realtime Database presence, the Firestore profile cache and FCM |
| `bsdc-second` | the thirteen corporate apps     | Staff authentication and corporate realtime channels                            |

Only `bsdc-bd` is configured here. The corporate apps authenticate against
`bsdc-second` and their realtime channels live under a `corporate/` root that
this repository does not govern, so nothing in `firebase.json` deploys to them.

### Corporate realtime authorization/deployment gate

`corporate-kit/src/data/realtime.ts` reads and writes
`corporate/channels/{channelId}/messages` in `bsdc-second`. That transport is
**not release-authorized by this repository**. Before enabling or deploying it,
an owner must provide and review the live `bsdc-second` Realtime Database
ruleset, map each channel to its Postgres membership/role policy, deploy that
ruleset to `bsdc-second` separately, and verify allowed and denied channel
access with corporate test identities. The `bsdc-bd` files above must never be
used as a substitute: they govern a different project and a different data
layout. Until those external steps are recorded and verified, corporate chat
integration remains an open release gate; no permissive rules are implied here.

## Files

- `firestore.rules` — deny by default. `users/{uid}` is readable only by its own
  member or by active staff, so a signed-out visitor cannot read the profile
  cache or the notification and privacy maps inside it; `usernames/{username}` is
  a get-only uniqueness index for signed-in members; `devices/{uid}/tokens/*` is
  private per member. Writes are restricted to the owning member, must carry
  exactly the keys the validators list, and cannot touch role or moderation
  fields. `createdAt` is immutable once written.
- `database.rules.json` — presence only, in practice. Any signed-in member may
  read any member's `presence/{uid}` node because the public profile page draws
  an online indicator for somebody else; a member who hides their activity
  (`privacy.showActivity`) publishes nothing at all, so there is nothing to read.
  Writes are self-only, validated, and closed to invented children. `typing` and
  `counters` are shaped for future use and are not readable by anybody: typing
  indicators travel over Supabase Realtime broadcast channels instead. Every
  other path is closed at the root.

`main-site/src/test/firebase-rules-parity.test.ts` compares both files against
the client code that reads and writes them, so a key, a path or a reader cannot
change on one side alone.

## Deploy

Merging a change to `firebase/**` or `firebase.json` into `main` runs the
**Deploy Firebase rules** workflow. It deploys each policy file to `bsdc-bd` with
the protected `FIREBASE_SERVICE_ACCOUNT_BSDC_BD` Actions secret, so a rule change
reaches production with the app code that depends on it. The workflow fails
rather than silently skipping a deploy when that credential is absent.

The two targets deploy as **separate steps**. A single
`firebase deploy --only firestore:rules,database` runs every target's validation
phase before any target uploads, so one refused API call ships nothing at all —
which is what the first three runs of this workflow did: each died inside the
Firestore rules compile call, and the Realtime Database policies were validated
and then never uploaded. Splitting them makes each target's outcome independent
and individually reported, and the job still fails while either one is
undeployed.

### Roles the deploy identity needs

| Target            | API                               | Role                           |
| ----------------- | --------------------------------- | ------------------------------ |
| Realtime Database | `firebasedatabase.googleapis.com` | `roles/firebasedatabase.admin` |
| Firestore rules   | `firebaserules.googleapis.com`    | `roles/firebaserules.admin`    |

A `403 The caller does not have permission` from
`firebaserules.googleapis.com/v1/projects/bsdc-bd:test` means the second role is
missing. That is an IAM problem on the project, not a problem with the rules
file, and it is the reason every run before 2026-12 failed. Grant it once:

```bash
gcloud projects add-iam-policy-binding bsdc-bd \
  --member="serviceAccount:<the client_email inside FIREBASE_SERVICE_ACCOUNT_BSDC_BD>" \
  --role="roles/firebaserules.admin"
```

Firebase Rules Admin is the smallest role that permits testing and releasing
rulesets. Until it is granted the workflow stays red on purpose: `firestore.rules`
in this repository and the rules enforced in production are then different
documents, and no client test can tell which one is being enforced.

### Inspecting what production actually runs

A rules deploy **replaces the whole document**; anything configured by hand in
the console does not survive it. To read the live Realtime Database ruleset
before deploying:

```bash
firebase database:rules:list --project bsdc-bd
firebase database:rules:get <rulesetId> --project bsdc-bd
```

Firestore's live ruleset is under Console → Firestore → Rules, where the deployed
version and its source are shown.

### Local recovery

Authenticate the Firebase CLI with a service account for `bsdc-bd` holding both
roles above, then deploy the targets one at a time so a refusal on one cannot
hide the other:

```bash
firebase deploy --only database --project bsdc-bd
firebase deploy --only firestore:rules --project bsdc-bd
```

Realtime Database is deliberately kept small: Supabase Postgres is the source of
truth for durable data, Firestore holds the fast profile cache, and the Realtime
Database carries only ephemeral signals.
