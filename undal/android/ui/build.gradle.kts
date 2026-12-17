import org.jetbrains.kotlin.gradle.dsl.JvmTarget
/**
 * `:ui` — the design system: the Compose theme, the tokens, and the components the three
 * flavours share.
 *
 * It depends on `:core` (for `Money`, which every price component formats) and on
 * Compose. It does **not** depend on `:data`: a component that could call the network is a
 * component that will, and a preview that fetches is a preview that fails in the editor.
 *
 * The resource directory is declared explicitly because AGP compiles `src/main/res` and a
 * theme lives there — moving the app's `themes.xml` here means a future second app gets
 * the same launch colour without copying it.
 */
plugins {
    id("com.android.library")
    kotlin("android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "bd.info.undal.app.ui"
    compileSdk = 36
    buildToolsVersion = "36.0.0"

    defaultConfig {
        minSdk = 26
    }

    buildFeatures {
        compose = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }


    // Same rule as the app module: AGP compiles `src/main/java` by default, so the
    // Kotlin directory has to be declared or the theme is silently not in the compilation
    // and every screen fails with an unresolved `UndalTheme`.
    sourceSets {
        getByName("main") { kotlin.srcDir("src/main/kotlin") }
        getByName("test") { kotlin.srcDir("src/test/kotlin") }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_17
    }
}

dependencies {
    api(project(":core"))

    val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
    api(composeBom)
    api("androidx.compose.ui:ui")
    api("androidx.compose.material3:material3")
    api("androidx.compose.ui:ui-tooling-preview")
    debugApi("androidx.compose.ui:ui-tooling")

    testImplementation("junit:junit:4.13.2")
    testImplementation("com.google.truth:truth:1.4.2")
}

// The theme test walks up from the working directory to find `tokens.css`; pinning the
// working directory to the module keeps that walk deterministic regardless of where
// Gradle was launched from.
tasks.withType<Test>().configureEach {
    workingDir = project.projectDir
    useJUnit()
}
