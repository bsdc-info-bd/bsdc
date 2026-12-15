# 08 — Response 06: Discover, Search & Opportunities

## Objective

Unify search, voice, communities, and opportunities into one fast discovery system.

## In scope

- Global search
- Voice search
- Groups/channels
- Events/RSVP
- Jobs/applications
- Gigs/proposals
- Projects/stars
- Courses/quizzes
- Profiles
- Playground
- Saved opportunities/searches

## Out of scope

- Marketplace vendor console
- Staff moderation queue

## Primary files

- `android-app/feature/discover/src/main/kotlin/bd/info/bsdc/app/feature/discover/*`
- `android-app/feature/feed/src/main/kotlin/bd/info/bsdc/app/feature/feed/ChannelFeedScreen.kt`

## Implementation steps

1. Read the current implementation and existing tests for the touched modules.
2. Add or update interfaces and UiState models before changing composables.
3. Implement behavior behind the existing public screen APIs where possible.
4. Add BN and EN strings for every new user-facing message.
5. Add loading, empty, error, offline, and unauthorized states.
6. Add or update unit tests for business rules and state transitions.
7. Add or update Compose UI/contract tests for navigation and back behavior.
8. Run module tests, lint, and manifest checks.
9. Update `06-screen-inventory.csv`, `07-feature-parity-matrix.csv`, and `10-execution-backlog.json`.

## Tests

- DiscoverSearchEngine tests
- Voice recognizer state tests
- Geo privacy tests
- Job/gig/project flow tests
- Course quiz tests

## Acceptance criteria

- [ ] Search works offline for saved/recent
- [ ] Voice search uses system recognizer
- [ ] Group/channel deep links land correctly
- [ ] Apply/propose flows validate and retry
- [ ] Profiles show follow/block/edit correctly

## Rollback

Keep existing discover repository; add UiState per section.

## Evidence to attach

- Test report summary
- Lint report
- Screenshots or screen recordings for changed screens
- Device matrix results
- Updated backlog status
