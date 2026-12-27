# BSDC Native Android Release R8 Rules
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Kotlinx Serialization (including R8 fullMode)
-keepattributes *Annotation*,InnerClasses,Signature
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class kotlinx.serialization.json.** {
    *** Companion;
}
-keepclasseswithmembers class kotlinx.serialization.json.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class bd.info.bsdc.app.**$$serializer { *; }
-keepclassmembers class bd.info.bsdc.app.** {
    *** Companion;
}
-keep @kotlinx.serialization.Serializable class bd.info.bsdc.app.** { *; }
-keepclassmembers @kotlinx.serialization.Serializable enum bd.info.bsdc.app.** { *; }

# Ktor Client & OkHttp under R8 fullMode
-keep class io.ktor.client.engine.okhttp.** { *; }
-keepclassmembers class * implements io.ktor.client.HttpClientEngineContainer { *; }
-dontwarn org.slf4j.**
-dontwarn java.awt.**
-dontwarn javax.naming.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**

# Preserve Android Credential Manager & Play Services Auth providers under R8
-keep class androidx.credentials.** { *; }
-keep class com.google.android.libraries.identity.googleid.** { *; }

# Preserve core Java check-digit & router signatures used across JNI/reflection
-keep class bd.info.bsdc.app.core.common.** { *; }

# Strip verbose debug logs in release APK/AAB
-assumenosideeffects class android.util.Log {
    public static boolean isLoggable(java.lang.String, int);
    public static int v(...);
    public static int d(...);
}

# Preserve CameraX, MLKit Barcode, ZXing, Location Services, and isolated WebView callbacks
-keep class androidx.camera.** { *; }
-keep class com.google.mlkit.vision.barcode.** { *; }
-keep class com.google.zxing.** { *; }
-keep class com.google.android.gms.location.** { *; }
-dontwarn com.google.mlkit.**
-dontwarn androidx.camera.**

# WorkManager instantiates this connected-network recovery worker by class name.
-keep class bd.info.bsdc.app.core.sync.MessengerOutboxWorker { *; }

# Room Persistence (entities, DAOs, generated _Impl classes under R8 fullMode)
-keep class * extends androidx.room.RoomDatabase
-keep @androidx.room.Entity class * { *; }
-keep @androidx.room.Dao class * { *; }
-keepclassmembers class * extends androidx.room.RoomDatabase {
    <init>(...);
}
-dontwarn androidx.room.paging.**

# OpenStreetMap (osmdroid) tile sources, caches & overlays
-keep class org.osmdroid.** { *; }
-dontwarn org.osmdroid.**

# RBAC Staff Console (:feature:staff) & Kotlinx Serialization typed navigation routes
-keep @kotlinx.serialization.Serializable class bd.info.bsdc.app.feature.staff.** { *; }
-keep,includedescriptorclasses class bd.info.bsdc.app.feature.staff.**$$serializer { *; }
-keep @kotlinx.serialization.Serializable class bd.info.bsdc.app.navigation.** { *; }
-keep,includedescriptorclasses class bd.info.bsdc.app.navigation.**$$serializer { *; }

# Spatial Emerald 2.0 AGSL RuntimeShader fallback safety (API < 33)
-dontwarn android.graphics.RuntimeShader
-dontwarn android.graphics.RenderEffect

# Firebase Auth, Cloud Messaging, and App Check/Installations reflection safety
-keepattributes Signature,InnerClasses,EnclosingMethod
-keep class com.google.firebase.auth.** { *; }
-keep class com.google.firebase.messaging.** { *; }
-keep class com.google.firebase.components.** { *; }
-dontwarn com.google.firebase.**
-dontwarn com.google.errorprone.annotations.**

# Biometric prompt & Android Keystore secure preferences
-keep class androidx.biometric.** { *; }
-keep class bd.info.bsdc.app.core.auth.BsdcSecurePrefs { *; }

