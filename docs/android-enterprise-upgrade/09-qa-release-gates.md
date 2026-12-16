# 09 — QA, Performance, Security, and Release Gates

## 1. Test strategy

| Layer | Tooling | Purpose |
|---|---|---|
| Unit | JUnit 4, Kotlin test, coroutines-test | Business rules, routers, engines, repositories, mappers. |
| Structural contract | Existing source-scanning tests | Back navigation, routing, verified marks, baseline profile. |
| Compose UI | Compose UI Test, ActivityScenario | Navigation, auth gates, deep links, screen states. |
| Instrumented | Espresso / AndroidX Test | Real device behavior, permissions, intents, App Links. |
| Database | Room in-memory tests | DAOs, migrations, account wipe, outbox. |
| Network | MockWebServer, fake repositories | RPC contracts, error mapping, retry. |
| Performance | Macrobenchmark-style smoke tests | Cold start, scroll, image load, messenger open. |
| Security | Lint, manifest checks, dependency review | Cleartext, permissions, secrets, R8. |
| Release | `verify-release-apk.mjs`, adb App Links | Signature, version, assetlinks, manifest. |

## 2. Device matrix

Minimum matrix for release:

| Device class | Android versions | Notes |
|---|---|---|
| Low-RAM phone | Android 10–12 | 3 GB RAM, 360dp width, battery saver. |
| Mainstream phone | Android 13–14 | 120 Hz, dark/light, BN/EN. |
| Flagship phone | Android 15 | 144 Hz, edge-to-edge, predictive back. |
| Tablet/foldable | Android 14–15 | Navigation rail, two-pane layouts. |
| Emulator | API 26, 35 | CI smoke and App Links. |

The Android workflow provisions an API 35 Google APIs emulator for the deep-link ActivityScenario smoke tests (trusted cold-link recreation and warm `singleTop` delivery). This is a partial automation gate only; API 26, force-stop/process-death, on-device App Links verification, and the physical-device matrix remain required release evidence.

## 3. Performance budgets

| Metric | Budget |
|---|---|
| Cold start to first frame | < 1.5s on mainstream device |
| Cold start to interactive feed | < 3s on mainstream device |
| Feed scroll | 60 fps on 120 Hz device; no jank from image load |
| First image load | Thumbnail first; full image crossfade without blocking scroll |
| Messenger open | Cached threads visible < 500ms |
| Checkout step transition | < 300ms |
| App size | Track AAB size; no unused dependencies |
| Memory | No OOM on 3 GB device with 150 MB Coil cache |

## 4. Security checklist

- [ ] No service-role keys, server secrets, or private keys in the app.
- [ ] `usesCleartextTraffic=false`.
- [ ] No background location permission.
- [ ] No `RECORD_AUDIO` permission.
- [ ] Camera/location/notification permissions are contextual.
- [ ] App Links and push payloads validated.
- [ ] Admin/staff routes RBAC-gated.
- [ ] Account switch wipes user-scoped data.
- [ ] Sign-out revokes FCM token and push devices.
- [ ] Biometric lock protects sensitive settings.
- [ ] R8/ProGuard keeps required code.
- [ ] Release signing keystore is protected in CI secrets.
- [ ] Assetlinks fingerprint matches the release certificate.

## 5. Play Store compliance

- [ ] Data safety form matches actual data use.
- [ ] Permissions declarations match manifest and Play Console.
- [ ] No broad storage permission.
- [ ] No background location.
- [ ] No microphone permission.
- [ ] Account deletion path is visible and functional.
- [ ] Privacy policy and terms are reachable in-app.
- [ ] Target API level meets current Play requirements.
- [ ] 64-bit AAB is built.
- [ ] Pre-launch report has no P0/P1 issues.

## 6. Release process

1. Merge response branch to `main` after CI passes.
2. Tag `android-vX.Y.Z`.
3. CI builds signed APK and AAB.
4. Verify release APK/AAB with `android-app/scripts/verify-release-apk.mjs`.
5. Extract SHA-256 fingerprint.
6. Confirm `ANDROID_CERT_FINGERPRINT` on `bsdc` and `bsdc-vf` Pages projects.
7. Redeploy Pages projects if fingerprint changed.
8. Verify assetlinks on device.
9. Upload AAB to Play Console internal track.
10. Run pre-launch report and manual device matrix.
11. Promote to closed track, then production staged rollout.
12. Monitor crash-free rate, ANRs, App Links success, push delivery, and checkout errors.

## 7. Rollback

- Halt staged rollout in Play Console.
- Promote previous stable AAB.
- If assetlinks fingerprint changed incorrectly, restore previous fingerprint and redeploy Pages projects.
- If a backend contract changed, revert the Android change or deploy a compatible backend fix.
- Keep the previous APK for internal distribution and diagnostics.

## 8. Definition of done

A response is done when:

- code is merged;
- tests pass;
- lint passes;
- manifest checks pass;
- backlog and parity matrices are updated;
- release evidence is attached;
- rollback is documented;
- no P0/P1 defects remain open for that scope.
