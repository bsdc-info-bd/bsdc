/**
 * `:data` — the HTTP client, the session, and the shape of every failure.
 *
 * It depends on `:core` and on OkHttp, and on nothing else. Compose is deliberately
 * absent: a screen that could construct an `OkHttpClient` would be a screen that decides
 * its own timeout, and the one place a timeout is decided is `ApiClient.defaultClient()`
 * — tuned for a Dhaka mobile network rather than a fibre office.
 *
 * The dependency direction is enforced by the module graph, not by review:
 *
 *     :core  ←  :data  ←  :ui  ←  :app
 *
 * A `:data` file cannot import a Compose type (the module does not have the dependency),
 * and an `:app` screen cannot reach PostgREST directly (there is no client there). That is
 * the same rule the Workers' `Deps` object enforces on the server, applied to the phone.
 *
 * `testFixtures` is where the fakes live — `FakeRiderApi`, a scripted `TokenProvider`, an
 * OkHttp `Interceptor` that replays a recorded Worker envelope — so that the three
 * flavours' tests share one definition of "what a 401 looks like" instead of three that
 * drift.
 */
plugins {
    kotlin("jvm")
    kotlin("plugin.serialization")
    `java-test-fixtures`
}

kotlin {
    jvmToolchain(17)
    compilerOptions {
        allWarningsAsErrors.set(true)
    }
}

dependencies {
    api(project(":core"))
    api("com.squareup.okhttp3:okhttp:4.12.0")
    api("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")

    testImplementation("junit:junit:4.13.2")
    testImplementation("com.google.truth:truth:1.4.2")
    testImplementation("com.squareup.okhttp3:okhttp")
}

dependencies {
    // `ApiClient.execute` is a suspend function; the transport test drives it from
    // `runBlocking`, which is the only coroutine API a plain JVM unit test needs.
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.9.0")
}
