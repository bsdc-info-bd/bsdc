# BSDC — Bangladesh Software Development Community

The open community platform for Bangladeshi and worldwide software developers.
A platform of **RRC Development** — Rizwan Rahim Chowdhury, CEO.

- Primary site: https://www.bsdc.info.bd
- First deployment: https://bsdc.pages.dev
- Repository: https://github.com/bsdc-info-bd/bsdc
- Contact: hello@bsdc.info.bd · bsdc.rrc@gmail.com

> BSDC is released under **PASVL-1.0** (Public Availability with Source-Code
> Visibility License). The source is public: read it, audit it, learn from it,
> teach with it, cite it, file issues and send patches. **Deployment** — running
> this as a service anyone can reach — requires a **LOSDA** (Letter of Software
> Deployment Approval) issued by RRC Development. See [LICENSE](./LICENSE),
> [NOTICE](./NOTICE) and [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
> Request a LOSDA: hello@bsdc.info.bd.

## Architecture

One repository, one folder per deployable application. **Every web app is a
standalone Vite + React 18 + TypeScript project with its own pinned lockfile
(`package-lock.json`) and its own Cloudflare Pages project.** The twelve
corporate staff consoles compile one shared source folder, `corporate-kit/`,
through a path alias: it is not a published package and is never deployed, it
exists so that the staff tools cannot drift into conflicting answers to the same
question. All BSDC apps share the same Supabase, Firebase, and ImgBB backend
(`undal/` is a separate isolated delivery platform in this monorepo with its own
CI workflows and migrations `0154`–`0203`).

| #   | Folder                  | Pages project  | Domain                                                        | Access |
| --- | ----------------------- | -------------- | ------------------------------------------------------------- | ------ |
| 1   | `main-site/`            | `bsdc`         | www.bsdc.info.bd                                              | Public |
| 2   | `admin-site/`           | `bsdc-admin`   | admin.corporate.main.bsdc.info.bd                             | Staff  |
| 3   | `moderator-site/`       | `bsdc-mod`     | moderator.corporate.bsdc.info.bd                              | Staff  |
| 4   | `performance-site/`     | `bsdc-perf`    | performance.site.main.bsdc.info.bd                            | Staff  |
| 5   | `config-site/`          | `bsdc-config`  | config.site.main.bsdc.info.bd                                 | Staff  |
| 6   | `users-admin-site/`     | `bsdc-uadmin`  | users.admin.main.bsdc.info.bd                                 | Staff  |
| 7   | `users-moderator-site/` | `bsdc-umod`    | users.moderator.bsdc.info.bd                                  | Staff  |
| 8   | `customize-site/`       | `bsdc-custom`  | customize.site.main.bsdc.info.bd                              | Staff  |
| 9   | `ip-site/`              | `bsdc-ip`      | ip.corporate.main.bsdc.info.bd                                | Staff  |
| 10  | `status-site/`          | `bsdc-status`  | status.site.main.bsdc.info.bd                                 | Staff  |
| 11  | `connect-site/`         | `bsdc-connect` | connect.live.chat.main.bsdc.info.bd                           | Staff  |
| 12  | `certificate-site/`     | `bsdc-cert`    | generate.certificate.main.bsdc.info.bd                        | Staff  |
| 13  | `vf-site/`              | `bsdc-vf`      | vf.main.bsdc.info.bd                                          | Public |
| 14  | `notice-site/`          | `bsdc-notice`  | notice.site.main.bsdc.info.bd                                 | Staff  |
| 15  | `android-app/`          | —              | Pure native Kotlin 2.0 + Java 21 + Jetpack Compose (20 modules, `bd.info.bsdc.app`) | Store  |
| 16  | `brand/`                | —              | Master brand asset library (not deployed)                     | —      |
| —   | `corporate-kit/`        | —              | Shared source for the twelve corporate consoles (not deployed) | —      |

> **Enterprise Upgrade Ledger:** Active security hardening, 3D motion, real-time alerts, and 100% Web ↔ Android bidirectional parity tracking lives in [`docs/upgrade-ledger.md`](./docs/upgrade-ledger.md) (generated from [`docs/bsdc-enterprise-3d-upgrade-master-prompt.md`](./docs/bsdc-enterprise-3d-upgrade-master-prompt.md)). Run `node scripts/check-parity.mjs --check` to verify parity drift locally.

### Data layer

- **Supabase Postgres** — primary SQL source of truth for every feature.
- **Firebase Realtime Database** — all realtime: chat, presence, typing, counters.
  - `bsdc-bd` powers the main site and Android app.
  - `bsdc-second` powers every corporate/staff app.
- **Firestore** — small runtime config and cache collections only.
- **ImgBB** — all user-uploaded images across BSDC (avatars, covers, posts, comments, chat images, projects, marketplace products), compressed client-side to WebP and uploaded via `/api/media/upload`. No video, voice, or generic file uploads, and no second image host. The full pipeline, its failure modes and the commands that verify a live deployment are in [`docs/upload-pipeline.md`](./docs/upload-pipeline.md).
- **OpenStreetMap / Leaflet** — all maps, plus a direct "Open in Google Maps" link.

### Serverless

Request-time logic lives in each app's `functions/` directory as **Cloudflare
Pages Functions** (TypeScript) — API endpoints, the media repair proxy, the OAuth
and claim bridges. SEO is solved with build-time prerendering plus Pages Function
endpoints (`/sitemap.xml`, `/rss.xml`, `/robots.txt`).

There is exactly **one standalone Cloudflare Worker**, and it is not SSR:

| | |
| --- | --- |
| **`push-worker/`** | Push delivery. A cron trigger every minute picks up what the database says is waiting and sends one RFC 8291-encrypted Web Push per device — the words included, so a phone whose browser is closed shows the notification without waking the app first. It also serves `GET /health` and an authenticated `POST /run` for an operator. |

It is a separate deployment because a Pages Function cannot hold a cron trigger,
and because a notification for a closed browser has to be sent when nobody is
asking. Everything it does is on the Workers **free** plan: one invocation a
minute is 1,440 a day against a 100,000 a day allowance. Setup, secrets and the
scheduler are in [`docs/push-runbook.md`](./docs/push-runbook.md).

The push path exists twice on purpose. `main-site/functions/api/push/flush.ts`
sends an empty wake-up and is the fallback if the Worker is ever down or has not
been deployed; the Worker sends the words. Both are gated by the same
`PUSH_FLUSH_SECRET`, checked by the database, and neither holds a service key.

## Local development

```bash
cd main-site
cp .env.example .env.local   # fill in the public VITE_* values
npm install
npm run brand                # generate favicons, PWA icons and OG images
npm run dev                  # http://localhost:5173
```

Quality gates (must all pass in every app, every time):

```bash
npm run typecheck   # tsc --noEmit, strict
npm run lint        # eslint, zero warnings
npm run test        # vitest
npm run build       # vite build
```

## Environment variables

Every app ships a documented `.env.example`. Public values are prefixed `VITE_`
and are safe to ship in the client bundle. **Server-only secrets are never
committed** — they are entered in Cloudflare Pages → Settings → Environment
Variables (encrypted) and read inside Pages Functions via `context.env`.
See [SECURITY.md](./SECURITY.md) for the secret matrix and rotation runbook.

## Production recovery (October 2026)

The launch inventory is not a guarantee of production behavior. The current
repository-based investigation, implemented fixes, open security risks and
release acceptance criteria are in [the production recovery plan](./docs/production-recovery-plan.md).
The reusable detailed execution brief is [the BSDC master implementation prompt](./docs/bsdc-master-implementation-prompt.md).
Whole-platform local gate results and remaining release blockers are in
[release readiness](./docs/release-readiness.md). Run `node scripts/release-check.mjs --install`
to reproduce the package checks.

Images have their own history and their own verification:
[`docs/picture-delivery.md`](./docs/picture-delivery.md) records why pictures
stopped loading and what makes that impossible, and
`node scripts/verify-media.mjs https://www.bsdc.info.bd` asks a live deployment
whether it can accept a picture and serve one back.
Actual Chromium public-browser results are in [browser acceptance](./docs/browser-acceptance.md).
Run `cd main-site && npm run test:browser` on Node 22+ for desktop/mobile-emulation smoke tests.
Production/browser verification remains separate from local build and SQL proofs.

## Delivery plan

The platform is delivered in 20 build responses (see `docs/delivery-plan.md`).

| Response | Module                                  |
| -------- | --------------------------------------- |
| 1        | Foundation & design system              |
| 2        | Authentication & identity               |
| 3        | Data core (Supabase / RTDB / Firestore) |
| 4        | Universal composer & content engine     |
| 5        | Feed & 4-stage ranking engine           |
| 6        | Social graph & interactions             |
| 7        | BSDC Messenger                          |
| 8        | Communities                             |
| 9        | Jobs, freelance, projects, playground   |
| 10       | Search & notifications                  |
| 11       | Marketplace (customer)                  |
| 12       | Marketplace (vendor)                    |
| 13       | Ads system                              |
| 14       | Admin panel core & plugin system        |
| 15       | Admin analytics & PDF reports           |
| 16       | Corporate network I                     |
| 17       | Corporate network II (trust empire)     |
| 18       | SEO engine & branding studio            |
| 19       | PWA, i18n, Android, performance         |
| 20       | Verification, audit & launch            |

## Deploying

| Workflow                         | Does                                                                | Runs on                     |
| -------------------------------- | ------------------------------------------------------------------- | --------------------------- |
| `.github/workflows/ci.yml`       | Five gates per package, plus the licence gate and the push worker    | Every push                  |
| `.github/workflows/database.yml` | Builds the schema from nothing, proves it, then migrates production | Changes to `supabase/**`    |
| `.github/workflows/deploy.yml`   | Ships the fourteen apps to Cloudflare Pages, and the push worker    | Push to `main`              |
| `.github/workflows/android.yml`  | Debug APK always, signed APK and AAB on an `android-v*` tag         | Changes to `android-app/**` |

The runbook, the secret inventory and the first-deployment order are in
[docs/deploying.md](./docs/deploying.md). Migrations can also be applied by
hand with `node scripts/db-push.mjs --dry-run` and then without the flag.

## Verifying the build

Two commands reproduce every number anybody is asked to believe about this
repository. Both exit non-zero on a failure, so either can be wired into
continuous integration.

```bash
node scripts/audit.mjs            # 107-point launch audit  -> docs/launch-audit.md
node scripts/count-registry.mjs   # the counted registry    -> docs/feature-registry.md
```

At the launch commit: 107 checkpoints with no failures, 627 tests across
sixteen packages, 101 tables under row level security with 185 policies, and
initial JavaScript between 100 and 205 KB gzip against a 250 KB budget on all
fourteen applications.

## Licence

This repository is **PASVL-1.0**. Source public, deployment licensed:

- [LICENSE](./LICENSE) — the full text, from
  [bsdc-info-bd/PASVL_LOSDA](https://github.com/bsdc-info-bd/PASVL_LOSDA).
- [NOTICE](./NOTICE) — who the Author is, the issuing agent for a LOSDA, and
  every additional term PASVL §15.2 permits.
- [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md) — the dependency licence
  policy, and `node main-site/scripts/licence-report.mjs --check` which enforces
  it in CI. Currently 794 runtime packages: 792 permitted, none refused, two
  (prebuilt `libvips` for `sharp`) recorded with the reading that permits them.

Deploying this requires a **LOSDA**; request one through
[`templates/LOSDA-REQUEST.md`](https://github.com/bsdc-info-bd/PASVL_LOSDA/blob/main/templates/LOSDA-REQUEST.md).

## Ecosystem link partners (not built here)

rrc.bsdc.info.bd · cloud.bsdc.info.bd · news.bsdc.info.bd · wiki.bsdc.info.bd ·
docs.bsdc.info.bd · rrc.cloud.bsdc.info.bd
