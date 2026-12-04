plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "bd.info.bsdc.undal.rider"
    compileSdk = 35

    defaultConfig {
        applicationId = "bd.info.bsdc.undal.rider"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
    }

    signingConfigs {
        create("release") {
            val ks = rootProject.file("undal-release.jks")
            if (ks.exists()) {
                storeFile = ks
                storePassword = System.getenv("UNDAL_KEYSTORE_PASSWORD") ?: ""
                keyAlias = System.getenv("UNDAL_KEY_ALIAS") ?: ""
                keyPassword = System.getenv("UNDAL_KEY_PASSWORD") ?: ""
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            signingConfig = signingConfigs.getByName("release")
        }
    }

    buildFeatures { compose = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation(project(":core-network"))
    implementation(project(":core-database"))
    implementation(project(":core-ui"))
    implementation(project(":core-alarm"))
    implementation(project(":core-maps"))
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.camera:camera-camera2:1.4.0")
    implementation("androidx.camera:camera-lifecycle:1.4.0")
    implementation("com.google.mlkit:barcode-scanning:17.3.0")
}
