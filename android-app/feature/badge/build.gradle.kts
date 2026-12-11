import org.jetbrains.kotlin.compose.compiler.gradle.ComposeFeatureFlag
plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

android {
    namespace = "bd.info.bsdc.app.feature.badge"
    compileSdk = 35

    defaultConfig {
        minSdk = 26
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }

    kotlinOptions {
        jvmTarget = "21"
    }

    buildFeatures {
        compose = true
    }
}

// Strong skipping: memoises lambda instances and compares unstable arguments with equals(), so a
// composable is skipped unless something it actually reads changed. Every screen here passes a
// dozen lambdas into its cards and rows, which the default policy treats as non-skippable. See
// the note in feature/feed/build.gradle.kts; android.yml asserts no Compose module drops this.
composeCompiler {
    featureFlags.add(ComposeFeatureFlag.StrongSkipping)
}

dependencies {
    api(project(":core:model"))
    api(project(":core:common"))
    api(project(":core:designsystem"))
    api(project(":core:network"))
    // The review queue shows the NID photographs a member uploaded, through the
    // same ImgBB-backed image component the rest of the app uses.
    implementation(project(":core:media"))
    // One implementation of a taka, a Bangladeshi mobile number and an NID, not
    // a second one that can drift from the first: MkLogic already holds the
    // rules migration 0208 enforces, and t51 exists precisely because three
    // copies of one poisha is how a platform ends up disagreeing with itself.
    // feature:compose depends on feature:feed the same way.
    api(project(":feature:market"))

    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.kotlinx.coroutines.core)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.coil.compose)

    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.animation)
    implementation(libs.androidx.compose.foundation)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.material.icons.extended)
    implementation(libs.androidx.compose.ui.tooling.preview)
    debugImplementation(libs.androidx.compose.ui.tooling)

    testImplementation(libs.junit)
}
