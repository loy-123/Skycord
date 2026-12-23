plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.skycord.mobile"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.skycord.mobile"
        minSdk = 24
        targetSdk = 34
        versionCode = (System.getenv("SKYCORD_VERSION_CODE") ?: "1").toIntOrNull() ?: 1
        versionName = System.getenv("SKYCORD_VERSION_NAME") ?: "1.0.0"
    }

    signingConfigs {
        create("release") {
            val ksPath = System.getenv("SKYCORD_KEYSTORE_PATH")
            if (!ksPath.isNullOrBlank()) {
                storeFile = file(ksPath)
                storePassword = System.getenv("SKYCORD_KEYSTORE_PASS") ?: "skycord123"
                keyAlias = System.getenv("SKYCORD_KEY_ALIAS") ?: "skycord"
                keyPassword = System.getenv("SKYCORD_KEY_PASS") ?: "skycord123"
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            val ksPath = System.getenv("SKYCORD_KEYSTORE_PATH")
            signingConfig = if (!ksPath.isNullOrBlank()) signingConfigs.getByName("release") else signingConfigs.getByName("debug")
        }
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
}
