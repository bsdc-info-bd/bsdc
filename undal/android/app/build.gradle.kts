import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import org.gradle.api.tasks.testing.Test

/**
 * One module, three flavours.
 *
 * The API base URL is a build-time constant read from the environment (CI) or
 * `local.properties` (a developer's machine), and it is the *same* value the Workers
 * publish — never a hardcoded production host inside a Kotlin file, because a string
 * in an APK cannot be changed without a release.
 *
 * `rider` and `vendor` are the two flavours with screens so far, each with its own
 * `MainActivity`, container and tests. `customer` is declared so the shared code has a
 * real target to compile against and the flavour matrix is honest from day one.
 */
plugins {
    id("com.android.application")
    kotlin("android")
    kotlin("plugin.serialization")
    id("org.jetbrains.kotlin.plugin.compose")
}

val apiBase: String = run {
    val fromEnv = System.getenv("UNDAL_API_BASE")
    if (!fromEnv.isNullOrBlank()) return@run fromEnv
    val local = rootProject.file("local.properties")
    if (local.exists()) {
        val props = Properties()
        local.inputStream().use { props.load(it) }
        val value = props.getProperty("undal.api.base")
        if (!value.isNullOrBlank()) return@run value
    }
    // A development default, and deliberately not a production host: a debug APK
    // pointed at production by accident is how test orders reach real vendors.
    "https://core.api.undal.bsdc.info.bd"
}

val dispatchBase: String = run {
    val fromEnv = System.getenv("UNDAL_DISPATCH_API_BASE")
    if (!fromEnv.isNullOrBlank()) return@run fromEnv
    val local = rootProject.file("local.properties")
    if (local.exists()) {
        val props = Properties()
        local.inputStream().use { props.load(it) }
        val value = props.getProperty("undal.dispatch.api.base")
        if (!value.isNullOrBlank()) return@run value
    }
    "https://dispatch.api.undal.bsdc.info.bd"
}

val trackingBase: String = run {
    val fromEnv = System.getenv("UNDAL_TRACKING_API_BASE")
    if (!fromEnv.isNullOrBlank()) return@run fromEnv
    val local = rootProject.file("local.properties")
    if (local.exists()) {
        val props = Properties()
        local.inputStream().use { props.load(it) }
        val value = props.getProperty("undal.tracking.api.base")
        if (!value.isNullOrBlank()) return@run value
    }
    "https://tracking.api.undal.bsdc.info.bd"
}

android {
    namespace = "bd.info.undal.app"
    compileSdk = 36
    buildToolsVersion = "36.0.0"

    defaultConfig {
        applicationId = "bd.info.undal.app"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("String", "API_BASE", "\"$apiBase\"")
        // The customer app reads the rider's position from `tracking`, a separate
        // deployment with its own database role and rate limit. Declared for every
        // flavour because it is a build fact, not a screen's concern.
        buildConfigField("String", "TRACKING_API_BASE", "\"$trackingBase\"")
        // The order thread lives on the dispatch worker (R44): the rider is the person
        // most often mid-thread, and it is the worker the rider app already talks to.
        buildConfigField("String", "DISPATCH_API_BASE", "\"$dispatchBase\"")
    }

    flavorDimensions += "role"

    productFlavors {
        create("customer") {
            dimension = "role"
            applicationIdSuffix = ""
            // The customer app is the one that ships first (Response 17).
            versionNameSuffix = "-customer"
        }
        create("vendor") {
            dimension = "role"
            applicationIdSuffix = ".vendor"
            versionNameSuffix = "-vendor"
        }
        create("rider") {
            dimension = "role"
            applicationIdSuffix = ".rider"
            versionNameSuffix = "-rider"
        }
    }

    buildTypes {
        debug {
            isMinifyEnabled = false
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }


    sourceSets {
        getByName("main") {
            // AGP compiles `src/main/java`, not `src/main/kotlin`. Declaring it is
            // required rather than cosmetic: without this line every file in the
            // package tree is simply not in the compilation and the tests pass
            // against nothing.
            kotlin.srcDir("src/main/kotlin")
            manifest.srcFile("src/main/AndroidManifest.xml")
            // The launch theme now lives in `:ui`, which every flavour depends on. The
            // theme is declared once there rather than copied into three flavours, and
            // `ThemeTokensTest` proves its colours still match `tokens.css`.
        }
        getByName("test") { kotlin.srcDir("src/test/kotlin") }
        // Tests for a flavour live beside it and run only for that flavour: the rider
        // ViewModels are not on the customer flavour's classpath at all.
        getByName("testRider") { kotlin.srcDir("src/testRider/kotlin") }
        getByName("testCustomer") { kotlin.srcDir("src/testCustomer/kotlin") }
        getByName("testVendor") { kotlin.srcDir("src/testVendor/kotlin") }
        getByName("customer") { kotlin.srcDir("src/customer/kotlin") }
        getByName("vendor") { kotlin.srcDir("src/vendor/kotlin") }
        getByName("rider") { kotlin.srcDir("src/rider/kotlin") }
    }

    testOptions {
        unitTests.isIncludeAndroidResources = false
    }

    packaging {
        resources.excludes += setOf("/META-INF/{AL2.0,LGPL2.1}")
    }

    lint {
        // Lint failures are build failures: a lint warning that nobody reads is a
        // warning that was disabled in spirit.
        abortOnError = true
        warningsAsErrors = false
        checkDependencies = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_17
    }
}

// The theme test reads `packages/shared-ui/src/tokens.css` by walking up from the
// working directory; the module directory is inside the repository, so the walk
// finds the token file rather than depending on where Gradle was launched from.
tasks.withType<Test>().configureEach {
    workingDir = project.projectDir
}

dependencies {
    // The three shared modules. `:ui` re-exports the Compose BOM and the Compose
    // artifacts a screen needs, so the flavours declare only what is theirs.
    implementation(project(":core"))
    implementation(project(":data"))
    implementation(project(":ui"))

    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")
    implementation("androidx.core:core-ktx:1.15.0")

    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.9.0")
    testImplementation("com.google.truth:truth:1.4.2")
    testImplementation("com.squareup.okhttp3:okhttp")
}
