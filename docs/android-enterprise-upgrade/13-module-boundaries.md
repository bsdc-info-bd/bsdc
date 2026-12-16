# Android module boundaries — Response 02

## Dependency direction

```text
:app  -> :feature:* and :core:*
:feature:* -> :core:model, :core:common, :core:designsystem, and only the core capabilities they use
:core:* -> lower-level :core:* modules only
:core:model -> no Android, Compose, network, database, or project dependency
```

## Enforced rules

`android-app/scripts/verify-module-dependencies.mjs` parses the checked-in Gradle project edges without resolving Android dependencies. Its Node test suite includes invalid-graph fixtures. Android CI runs the validator before SDK provisioning so a boundary regression fails quickly.

- A feature may not depend on another feature or on `:app`.
- A core module may not depend on a feature module or `:app`.
- `:core:model` is a leaf; `:core:common` may depend only on `:core:model`.
- `:core:designsystem` cannot depend on repository/data/platform modules.
- `:core:database` and `:core:network` cannot depend on Compose or the design system.
- `:core:push` emits destinations/events and cannot depend on feature UI.
- `:app` is the only composition root allowed to know every feature module.

The previous `:feature:badge -> :feature:market` edge existed only to reuse Bangladesh phone/NID/transaction rules and taka formatting. Those pure primitives now live in `:core:common` (`BdInputRules`, `BdMoneyFormatter`), with `MkLogic` retaining delegating wrappers for marketplace callers. The previous `:feature:compose -> :feature:feed` edge existed only to share Markdown parsing/rendering; the parser, syntax highlighter, parser/highlighter tests, and reusable Compose blocks now live in `:core:designsystem`. Both feature-to-feature edges are removed rather than grandfathered into an allowlist.

The validator checks project dependencies and the Compose boundaries above; it is not a full Gradle/Kotlin dependency lockfile or an Android binary API check. Android CI runs these source-level checks before SDK provisioning, but compilation and test execution still require a successful CI run.

## Dependency-injection migration

`BsdcAppContainer` remains the active manual composition root and fallback. Response 02 adds a feature-owned `SystemDiagnosticsRepository` contract, a constructor-injected use case/ViewModel, and an app-owned `AndroidSystemDiagnosticsRepository` implementation. Tests provide fakes through that contract. The ViewModel is created by an explicit factory at the app navigation boundary.

The Hilt version-catalog aliases remain available, but no Hilt plugin, generated graph, or application annotation is enabled in this response. A later feature migrates only after its repository contract, ViewModel, fake-backed tests, and release checks are ready; the manual graph remains until then. The crash-reporting interface is wired through the same boundary, while its default adapter intentionally sends nothing until provider, consent, retention, and data-safety review are complete.

## Large-file split schedule

`12-large-file-split-plan.csv` tracks every current production Kotlin/Java source above 1,000 lines with task ID, exact baseline size, target response, split approach, and tests required. The Node gate re-scans `src/main` sources so new oversized files cannot silently bypass the plan. No large feature file was split in Response 02; preserve public screen behavior and deliver the splits alongside their owning feature responses.
