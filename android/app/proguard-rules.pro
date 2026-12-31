# R8 for the release build. Switch it off in build.gradle (shrinkRelease).
#
# What the libraries ship themselves is not repeated here: @capacitor/android keeps every class that
# extends Plugin with all its members (this covers the plugins registered in MainActivity and the
# Filesystem and Share plugins, which are loaded by name from capacitor.plugins.json), its plugin
# annotations and callback methods; Play Billing, Play services and AndroidX bring their own rules.
# Classes named in the manifest and in layouts are kept by the rules the build generates.

# Names stay as they are, so that a crash report can be read without the mapping file.
-dontobfuscate
# Line numbers in crash reports. Optimised code is still traced back with
# app/build/outputs/mapping/release/mapping.txt.
-keepattributes SourceFile,LineNumberTable
# Capacitor reads @CapacitorPlugin and the defaults of its values while the app runs.
-keepattributes RuntimeVisibleAnnotations,AnnotationDefault

# The app's own code is small. All of it is kept; what shrinks is the libraries.
-keep class dk.baldissera.spendvice.** { *; }

# Methods the page calls (Capacitor's bridge).
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
