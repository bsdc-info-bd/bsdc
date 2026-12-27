import org.jetbrains.kotlin.gradle.dsl.JvmTarget

import org.jetbrains.kotlin.compose.compiler.gradle.ComposeFeatureFlag
plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

android {
    namespace = "bd.info.bsdc.app.feature.feed"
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
    api(project(":core:designsystem"))
    api(project(":core:network"))
    api(project(":core:auth"))
    api(project(":core:media"))
    api(project(":core:database"))

    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.kotlinx.coroutines.core)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.androidx.paging.runtime)
    implementation(libs.androidx.paging.compose)
    implementation(libs.coil.compose)
    // The comment composer picks one picture from the device's photo picker
    // (0120). The picker launcher lives in activity-compose; without it the
    // screen compiles no way to choose a file at all.
    implementation(libs.androidx.activity.compose)

    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.animation)
    implementation(libs.androidx.compose.foundation)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.material.icons.extended)

    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.okhttp.mockwebserver)
}
