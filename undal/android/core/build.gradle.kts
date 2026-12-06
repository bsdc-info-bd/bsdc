/**
 * `:core` — the money, the clock, the calendar, the geofence arithmetic.
 *
 * **Why this is a module and not a package.** It is the only code in the Android tree
 * with no Android dependency at all: no `Context`, no `Bitmap`, no Compose, no OkHttp.
 * That is not a stylistic preference, it is what lets this code be *proved* on a JVM in
 * CI in seconds, and it is what makes an accidental `android.util.Log` in a money
 * formatter a compile error rather than a crash on a phone in the field.
 *
 * Three things follow from keeping it pure, and all three have already mattered:
 *
 *  - `Money.kt` is the only place poisha become a string. A `:vendor` screen that
 *    formatted its own ৳ symbol would be a second implementation, and two formatters
 *    disagree about padding within a release.
 *  - `Countdown.kt` is pure arithmetic over two timestamps, so the 119 s / 121 s accept
 *    boundary is a test with no fake clock and no coroutine scheduler.
 *  - `Hours.kt` reasons about a *week*, which is where a Saturday-only store gets its
 *    answer, and needs no locale, no timezone database and no device to decide it.
 *
 * The Kotlin serialization plugin is applied because the domain types in `:data` that
 * carry an address or a `Money` payload reference these classes; declaring it here keeps
 * the annotation `@Serializable` on the class rather than on a mirror of it.
 */
plugins {
    kotlin("jvm")
    kotlin("plugin.serialization")
}

kotlin {
    jvmToolchain(17)
    compilerOptions {
        // Warnings are errors in `:core` specifically. These files are small, stable and
        // depended on by everything else; a deprecation that is allowed to sit here is a
        // deprecation that reaches a release.
        allWarningsAsErrors.set(true)
    }
}

dependencies {
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")

    testImplementation("junit:junit:4.13.2")
    testImplementation("com.google.truth:truth:1.4.2")
}

tasks.withType<Test>().configureEach {
    useJUnit()
    testLogging {
        events("failed")
        exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL
    }
}
