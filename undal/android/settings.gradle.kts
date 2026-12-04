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

rootProject.name = "UndalAndroid"

include(
    ":core-network",
    ":core-database",
    ":core-ui",
    ":core-alarm",
    ":core-maps",
    ":app-customer",
    ":app-partner",
    ":app-rider"
)
