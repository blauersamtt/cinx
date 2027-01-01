import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

android {
    namespace = "app.heimkino"
    compileSdk = 37

    defaultConfig {
        applicationId = "app.heimkino"
        minSdk = 26
        targetSdk = 37
        versionCode = 21
        versionName = "0.10.0"
    }

    // Updates only install over the old app when every APK carries the same signature. The key lives
    // outside the repo (~/.cinx/cinx-release.keystore, or CINX_KEYSTORE). It is a copy of the debug key
    // that signed 0.4.0 to 0.5.0, so those installs update without uninstalling. Back it up: without it,
    // every phone and TV has to uninstall CINX once.
    val releaseKey = file(System.getenv("CINX_KEYSTORE") ?: "${System.getProperty("user.home")}/.cinx/cinx-release.keystore")
    signingConfigs {
        create("cinx") {
            storeFile = releaseKey
            storePassword = System.getenv("CINX_KEYSTORE_PASSWORD") ?: "android"
            keyAlias = System.getenv("CINX_KEY_ALIAS") ?: "androiddebugkey"
            keyPassword = System.getenv("CINX_KEY_PASSWORD") ?: "android"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("cinx")
        }
    }

    buildFeatures { compose = true }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }
}

kotlin {
    compilerOptions { jvmTarget.set(JvmTarget.JVM_17) }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2026.09.00"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended:1.7.8")
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.navigation:navigation-compose:2.10.2")
    implementation("androidx.datastore:datastore-preferences:1.3.0")

    implementation("androidx.media3:media3-exoplayer:1.9.4")
    implementation("androidx.media3:media3-exoplayer-hls:1.9.4")
    implementation("androidx.media3:media3-datasource-okhttp:1.9.4")
    implementation("androidx.media3:media3-ui:1.9.4")
    implementation("androidx.media3:media3-session:1.9.4")
    // FFmpeg audio decoders (DTS, TrueHD, AC-3, ...), built by the Jellyfin project as a plain library. No network use.
    implementation("org.jellyfin.media3:media3-ffmpeg-decoder:1.9.0+1")

    implementation("io.coil-kt.coil3:coil-compose:3.6.3")
    implementation("io.coil-kt.coil3:coil-network-okhttp:3.6.3")
    implementation("com.squareup.okhttp3:okhttp:5.5.1")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.13.0")
}
