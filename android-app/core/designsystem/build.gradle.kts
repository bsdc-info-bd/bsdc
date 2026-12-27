import org.jetbrains.kotlin.gradle.dsl.JvmTarget

import org.jetbrains.kotlin.compose.compiler.gradle.ComposeFeatureFlag
plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "bd.info.bsdc.app.core.designsystem"
    compileSdk = 36
    buildToolsVersion = "36.0.0"

    defaultConfig {
        minSdk = 26
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }



    buildFeatures {
        compose = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_21
    }
}

// Strong skipping mode. FeedPostCard takes ~20 lambda parameters and a data-class post, so
// under the default policy the compiler marks the card non-skippable: any recomposition of
// the caller recomposes every visible card, however unrelated the change. With strong
// skipping the compiler memoises lambda instances and compares unstable arguments with
// equals(), so a card recomposes only when its own post or interaction actually changed.
// Enabled in the feed path first (this module + core:designsystem, whose components the
// cards are built from); the remaining modules follow once this is proven on a device.
composeCompiler {
    featureFlags.add(ComposeFeatureFlag.StrongSkipping)
}

dependencies {
    api(project(":core:model"))
    api(project(":core:common"))

    implementation(platform(libs.androidx.compose.bom))
    api(libs.androidx.compose.ui)
    api(libs.androidx.compose.ui.graphics)
    api(libs.androidx.compose.ui.tooling.preview)
    api(libs.androidx.compose.animation)
    api(libs.androidx.compose.foundation)
    api(libs.androidx.compose.material3)
    api(libs.androidx.compose.material.icons.extended)
    debugImplementation(libs.androidx.compose.ui.tooling)
    implementation(libs.kotlinx.coroutines.core)
    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
}
