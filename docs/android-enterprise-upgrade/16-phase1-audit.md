# Phase 1 — Android screen audit and architectural blueprint

## Verified scope

- Branch: `arena/aff516b2-bsdc`.
- Typed route declarations in `BsdcNavGraph.kt`: **45**.
- Registered `composable<BsdcRoute.*>` destinations in `BsdcAppShell.kt`: **45**.
- Missing destinations: **0**. Extra destinations: **0**.
- The screen-by-screen matrix is `17-screen-audit-matrix.csv`; it records the actual destination and the next behavioral upgrade for every route.
- This is a source audit, not a claim of device, lint, or unit-test verification. Java, the Android SDK, and a usable Gradle runtime are unavailable in this sandbox.

## Priority findings

1. **The editor now has a foundation, not a completed screen migration.** The shared editor has immutable document/selection state, bounded snapshot history, command execution, source-ranged AST nodes, debounced parsing, paste sanitization, saveable state, hardware shortcuts, and an opt-in live-preview slot. The existing composer and comment/detail preview controls remain intact.
2. **Screen state is not uniform.** Routes exist, but loading, empty, offline/error, saveable draft, accessibility, optimistic-state, and pagination contracts vary by screen. The matrix identifies the exact next upgrade; no screen is marked production-complete without evidence.
3. **Feed interaction state has a single owner.** The feed has token-based interaction coordination. Detail/comment/edit drafts and pager contracts still require independent compilation and runtime verification. Do not replace the richer feed UI with a posts-only pager.
4. **Navigation is already typed.** Keep the existing 45-route graph and auth-gated deep-link queue. `AppNavigation.kt` and `DeepLinkRouter.kt` are façades over that implementation, not a second router.
5. **Theme roles are explicit.** `AppTheme.kt` provides light-first, dark, and system app tokens with matching semantic roles. The Markdown writing surface intentionally retains its established fixed-light editor tokens; this is the documented editor exception, not an accidental dark palette branch.

## Target architecture

```text
Intent (tap/type/shortcut/deep link)
    -> Screen ViewModel / editor command
    -> immutable EditorState / screen UiState (StateFlow)
    -> debounced Markdown parser on Dispatchers.Default
    -> source-ranged AST + metrics
    -> stable Compose rendering (keys, lazy lists, preview)
    -> repository / Room / network
    -> confirmed server snapshot
       (token-checked completion or explicit rollback)
```

### Editor state, spans, and history

- `EditorDocument`: UTF-16 text, anchor/focus selection, and optional IME composition.
- `MarkdownEditorState`: immutable document, bounded past/future snapshots, and revision.
- `EditorCommand` + `UndoRedoManager`: command entry point for formatting and text edits; snapshots remain the restoration-friendly memento used by Compose state.
- `MarkdownAst`: source-ranged block nodes, inline spans, list-item spans, and cursor lookup. Ranges are half-open UTF-16 ranges into the original source.
- `MarkdownParsePipeline`: debounced, latest-wins parsing on a supplied dispatcher; stale results are cancelled or ignored.
- `MasterpieceMarkdownEditor`: saveable document/history state, stale-parent-callback protection, sanitized paste, Ctrl/Cmd shortcuts, and optional shared preview/callbacks.

### Rendering and performance rules

- Parse full documents off the main thread and debounce rapid edits.
- Use stable post/comment IDs in lazy lists; never put a lazy preview inside another lazy scrolling container without an explicit host contract.
- Preserve selection and `ComposingRegion` through normalization; never split a surrogate pair or collapse a reversed selection.
- Sanitize pasted HTML and dangerous Markdown destinations before inserting text.
- Save text, selection, composition, and draft identity across recreation; do not restore stale server state over a newer local edit.
- Provide TalkBack labels, 48dp targets, reduced-motion behavior and BN/EN copy for every new control.

## Shared app architecture added

| Area | Implementation | Integration |
|---|---|---|
| App theme | `core/designsystem/.../AppTheme.kt` | `MainActivity` and persisted `AppUiPreferences`; Settings and command palette expose Light/Dark/System |
| Navigation | `app/ui/AppNavigation.kt` | Actual `NavHost` transitions and typed `NavController` helpers |
| Deep links | `app/ui/DeepLinkRouter.kt` | Activity, push, shell, and existing guest/auth policy |
| Content components | `core/designsystem/.../BsdcContentComponents.kt` | Author, tag, reaction, shimmer, error, and feed-card primitives using existing tokens |
| Editor | `MarkdownEditorAst.kt`, `EditorHistory.kt`, `MarkdownParsePipeline.kt`, `MasterpieceMarkdownEditor.kt` | Existing three rich-editor call sites remain source-compatible |

## Release evidence still required

Run touched-module unit tests, Android lint, debug/release compilation, strong-skipping checks, process-death/configuration tests, accessibility checks and representative device smoke tests. Update the matrix only with evidence; this document does not mark Phase 3 or the full application upgrade complete.
