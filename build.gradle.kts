plugins {
    id("com.android.application") version "9.5.3" apply false
    // Puts Kotlin 2.5.0 on the build classpath so AGP's built-in Kotlin and the Compose compiler match.
    id("org.jetbrains.kotlin.android") version "2.5.0" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.5.0" apply false
    id("org.jetbrains.kotlin.plugin.serialization") version "2.5.0" apply false
}
