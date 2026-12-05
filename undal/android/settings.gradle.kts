// The Undal Android apps — one module graph, three flavours.
//
// `customer`, `vendor` and `rider` share the design system, the networking layer and the
// money formatter, and differ in what they show and what they are allowed to do.
// One *module* with three flavours rather than three modules: a second module would mean
// a second copy of the API client, and the day the two copies disagree about how a 401 is
// retried is the day one app quietly stops working.
//
// The layering inside that module is where the split at the top comes from:
//
//   :core  pure Kotlin — money, clock, hours, loyalty. No Android, no network.
//   :data  OkHttp + kotlinx.serialization. Depends on :core only.
//   :ui    Compose theme and shared components. Depends on :core only.
//   :app   the three flavours. Depends on all three.
//
// The arrows only point one way, and Gradle enforces it: a `:data` file cannot import a
// Compose type because the dependency is not on its classpath. That is the same discipline
// the Workers get from their `Deps` object, applied to the phone — a screen cannot reach
// the network because there is no client on its classpath to reach it with.
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "undal-android"

// Order matters only for readability; Gradle resolves the graph itself.
include(":core")
include(":data")
include(":ui")
include(":app")
