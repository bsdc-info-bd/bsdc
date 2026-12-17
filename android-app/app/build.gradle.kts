import org.jetbrains.kotlin.gradle.dsl.JvmTarget

import org.jetbrains.kotlin.compose.compiler.gradle.ComposeFeatureFlag
plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

if (file("google-services.json").exists()) {
    apply(plugin = "com.google.gms.google-services")
}

/**
 * Deterministic monotonic Play Store version resolver (`PLAY-01`).
 *
 * Precedence:
 *  1. `versionCode`: `-PbsdcVersionCode` > `ANDROID_VERSION_CODE` > semver encoding
 *     `major * 1_000_000 + minor * 10_000 + patch * 100 + min(runNumber, 99)` when a
 *     release tag is provided > `GITHUB_RUN_NUMBER` (CI builds) > `1` (local dev).
 *  2. `versionName`: `-PbsdcVersionName` > `ANDROID_VERSION_TAG` / `GITHUB_REF_NAME`
 *     (when matching clean `X.Y.Z` after stripping `refs/tags/`, `android-v`, `v`)
 *     > `"1.0.0"` (never emits `0.0.0-build.*` strings in release binaries).
 *
 * Google Play requires every uploaded AAB to carry a strictly greater `versionCode`
 * (max `2_100_000_000`). Always pass `ANDROID_VERSION_CODE` or a higher release tag /
 * `GITHUB_RUN_NUMBER` in CI release workflows.
 */
fun resolveVersion(): Pair<Int, String> {
    val semverPattern = Regex("""^(\d+)\.(\d+)\.(\d+)$""")

    fun cleanSemver(raw: String?): String? {
        val cleaned = raw
            ?.trim()
            ?.removePrefix("refs/tags/")
            ?.replaceFirst(Regex("""^android-v?"""), "")
            ?.removePrefix("v")
            ?: return null
        return if (semverPattern.matches(cleaned)) cleaned else null
    }

    val propName = (findProperty("bsdcVersionName") as? String)?.let(::cleanSemver)
    val envTagName = cleanSemver(System.getenv("ANDROID_VERSION_TAG"))
        ?: cleanSemver(System.getenv("GITHUB_REF_NAME"))
    val versionName = propName ?: envTagName ?: "1.0.0"

    val runNumber = System.getenv("GITHUB_RUN_NUMBER")?.trim()?.toIntOrNull()?.coerceAtLeast(1)
    val explicitCode = (findProperty("bsdcVersionCode") as? String)?.trim()?.toIntOrNull()
        ?: System.getenv("ANDROID_VERSION_CODE")?.trim()?.toIntOrNull()

    val derivedCode = when {
        explicitCode != null && explicitCode > 0 -> explicitCode
        envTagName != null || propName != null -> {
            val match = semverPattern.matchEntire(versionName)!!
            val major = match.groupValues[1].toInt()
            val minor = match.groupValues[2].toInt().coerceAtMost(99)
            val patch = match.groupValues[3].toInt().coerceAtMost(99)
            val buildSlot = (runNumber ?: 0).coerceIn(0, 99)
            (major * 1_000_000 + minor * 10_000 + patch * 100 + buildSlot).coerceAtLeast(1)
        }
        runNumber != null -> runNumber
        else -> 1
    }.coerceIn(1, 2_100_000_000)

    return derivedCode to versionName
}

val (computedVersionCode, computedVersionName) = resolveVersion()

android {
    namespace = "bd.info.bsdc.app"
    compileSdk = 36
    buildToolsVersion = "36.0.0"

    defaultConfig {
        applicationId = "bd.info.bsdc.app"
        minSdk = 26
        targetSdk = 36
        versionCode = computedVersionCode
        versionName = computedVersionName
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"

        buildConfigField("String", "SITE_ORIGIN", "\"https://www.bsdc.info.bd\"")
        buildConfigField("String", "VF_ORIGIN", "\"https://vf.main.bsdc.info.bd\"")
        buildConfigField("String", "NEWS_ORIGIN", "\"https://news.bsdc.info.bd\"")
        buildConfigField("String", "PUSH_WORKER_ORIGIN", "\"https://push.api.bsdc.info.bd\"")

        val supabaseUrl = providers.environmentVariable("ANDROID_SUPABASE_URL").orNull.orEmpty().replace("\"", "")
        val supabaseKey = providers.environmentVariable("ANDROID_SUPABASE_PUBLISHABLE_KEY").orNull.orEmpty().replace("\"", "")
        val googleWebClientId = providers.environmentVariable("ANDROID_GOOGLE_WEB_CLIENT_ID").orNull.orEmpty().replace("\"", "")
        buildConfigField("String", "SUPABASE_URL", "\"$supabaseUrl\"")
        buildConfigField("String", "SUPABASE_PUBLISHABLE_KEY", "\"$supabaseKey\"")
        buildConfigField("String", "GOOGLE_WEB_CLIENT_ID", "\"$googleWebClientId\"")

        // A debug APK assembles fine with these empty, but at runtime SupabaseRestClient throws
        // 503 "Supabase is not configured in this build" on every call, so each networked screen
        // (feed, jobs, gigs, events, projects, market, messenger, staff console) renders its
        // "could not be loaded" empty state forever. Release builds refuse to assemble without them
        // (prepare-backend-env.mjs --require-supabase); debug builds only warn, so say it loudly here
        // rather than let a contributor stare at blank screens. See README -> Backend configuration.
        if (supabaseUrl.isBlank() || supabaseKey.isBlank()) {
            logger.warn(
                "BSDC: ANDROID_SUPABASE_URL / ANDROID_SUPABASE_PUBLISHABLE_KEY are not set, so " +
                    "BuildConfig.SUPABASE_URL is empty and every networked screen will fail to load at " +
                    "runtime with \"Supabase is not configured in this build\". Export both env vars " +
                    "before :app:assembleDebug (or install the CI-built APK). See android-app/README.md " +
                    "-> \"Backend configuration\".",
            )
        }
    }

    val releaseKeystorePath = providers.environmentVariable("BSDC_KEYSTORE_PATH").orNull

    signingConfigs {
        create("release") {
            if (!releaseKeystorePath.isNullOrBlank()) {
                val storePass = providers.environmentVariable("BSDC_KEYSTORE_PASSWORD").orNull.orEmpty()
                val alias = providers.environmentVariable("BSDC_KEY_ALIAS").orNull.orEmpty()
                val keyPass = providers.environmentVariable("BSDC_KEY_PASSWORD").orNull.orEmpty()
                    .ifEmpty { storePass }
                storeFile = file(releaseKeystorePath)
                storePassword = storePass
                keyAlias = alias
                keyPassword = keyPass
            }
        }
    }

    buildTypes {
        debug {
            versionNameSuffix = "-debug"
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
            if (!releaseKeystorePath.isNullOrBlank()) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }



    buildFeatures {
        compose = true
        buildConfig = true
    }

    packaging {
        resources {
            excludes += setOf(
                "/META-INF/{AL2.0,LGPL2.1}",
                "/META-INF/INDEX.LIST",
                "/META-INF/io.netty.versions.properties",
                "/META-INF/DEPENDENCIES",
            )
        }
    }

    lint {
        abortOnError = true
        warningsAsErrors = false
        checkReleaseBuilds = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_21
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
    implementation(project(":core:model"))
    implementation(project(":core:common"))
    implementation(project(":core:designsystem"))
    implementation(project(":core:permissions"))
    implementation(project(":core:network"))
    implementation(project(":core:auth"))
    implementation(project(":core:media"))
    implementation(project(":core:database"))
    implementation(project(":core:sync"))
    implementation(project(":core:push"))
    implementation(project(":feature:onboarding"))
    implementation(project(":feature:feed"))
    implementation(project(":feature:compose"))
    implementation(project(":feature:messenger"))
    implementation(project(":feature:notifications"))
    implementation(project(":feature:verify"))
    implementation(project(":feature:discover"))
    implementation(project(":feature:market"))
    implementation(project(":feature:news"))
    implementation(project(":feature:staff"))
    implementation(project(":feature:badge"))

    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.core.splashscreen)
    // Compiles the merged baseline profile (src/main/baseline-prof.txt) with ART on
    // first launch: cold start and the first feed scrolls run AOT, not interpreted.
    implementation(libs.androidx.profileinstaller)
    implementation(libs.androidx.appcompat)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.navigation.compose)
    implementation(libs.androidx.browser)

    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.animation)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.material3.window.size)
    implementation(libs.androidx.compose.material.icons.extended)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.coil.compose)
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.auth)

    testImplementation(libs.junit)
    androidTestImplementation(libs.androidx.test.core)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.espresso.core)
    debugImplementation(libs.androidx.compose.ui.tooling)
}
