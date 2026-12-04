# kotlinx.serialization generates a synthetic `Companion.serializer()` per class;
# R8 must keep it or every response fails to deserialise in a release build, which
# is the classic "works in debug, crashes in release" Android bug.
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.**

-keepclassmembers class bd.info.undal.app.** {
    *** Companion;
}
-keepclasseswithmembers class bd.info.undal.app.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class bd.info.undal.app.**$$serializer { *; }

# OkHttp reflects on these on some platforms.
-dontwarn okhttp3.**
-dontwarn okio.**
