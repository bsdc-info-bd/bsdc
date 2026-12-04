// The Undal Android apps — three flavours from one module.
//
// `customer`, `vendor` and `rider` share the design system, the networking layer and
// the money formatter, and differ in what they show and what they are allowed to do.
// One module with three flavours rather than three modules: a second module would
// mean a second copy of the API client, and the day the two copies disagree about
// how a 401 is retried is the day one app quietly stops working.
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

include(":app")
