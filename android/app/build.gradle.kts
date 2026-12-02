plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Release signing. The keystore never goes in git: the build workflow decodes it from the
// ANDROID_KEYSTORE_B64 secret into a temporary file and passes its path and password in here.
// Locally there's no signing config, so a release build comes out unsigned (fine for trying it).
val keystoreFile = System.getenv("ANDROID_KEYSTORE_FILE")?.let(::file)?.takeIf { it.exists() }
val keystorePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")

android {
    namespace = "org.baumiweb.dnd"
    compileSdk = 35

    defaultConfig {
        applicationId = "org.baumiweb.dnd"
        minSdk = 26
        targetSdk = 35
        // The build workflow numbers each build (-PversionCode); the app's updater compares these.
        versionCode = (findProperty("versionCode") as String?)?.toInt() ?: 1
        versionName = (findProperty("versionName") as String?) ?: "0.1.0"
        // The web client the app shows, and where it looks for updates. Same fixed address as the
        // Windows app (src/server.ts).
        buildConfigField("String", "SERVER_URL", "\"https://dnd.baumiweb.org\"")
    }

    signingConfigs {
        if (keystoreFile != null && keystorePassword != null) {
            create("release") {
                storeFile = keystoreFile
                storeType = "pkcs12"
                storePassword = keystorePassword
                keyAlias = "dndbaumiond"
                keyPassword = keystorePassword
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }

    buildTypes {
        debug {
            // `npm run dev` on this computer, as seen from the Android emulator (10.0.2.2 is the
            // host's localhost). For a phone on Wi-Fi, use the computer's LAN address instead.
            buildConfigField("String", "SERVER_URL", "\"http://10.0.2.2:5173\"")
            applicationIdSuffix = ".dev"
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release")
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
}
