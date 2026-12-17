// Root build file. Every version is declared here and nowhere else so that a
// dependency bump is one line, and so the CI cache key changes exactly when the
// dependency set does.
plugins {
    kotlin("jvm") version "2.2.21" apply false
    kotlin("android") version "2.2.21" apply false
    kotlin("plugin.serialization") version "2.2.21" apply false
    // Kotlin 2.0 moved the Compose compiler out of AGP. Without this plugin the
    // build fails outright; with the *wrong* version it fails on a hash mismatch,
    // which is why the version is pinned to the Kotlin version above, here.
    id("org.jetbrains.kotlin.plugin.compose") version "2.2.21" apply false
    id("com.android.application") version "8.10.1" apply false
    id("com.android.library") version "8.10.1" apply false
}
