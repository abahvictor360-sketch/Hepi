plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "app.hepi.android"
    compileSdk = 36

    defaultConfig {
        applicationId = "app.hepi.android"
        minSdk = 28 // Android 9: dispatchGesture, TYPE_ACCESSIBILITY_OVERLAY, takeScreenshot later
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
        // Hepi Pro: the developer's public key and plan address, from ../../licensing (see its README).
        // An empty key (the default) means the paywall can never turn on.
        fun planFile(name: String) = rootProject.file("../licensing/$name").takeIf { it.exists() }?.readText()?.trim().orEmpty()
        val planKey = System.getenv("HEPI_PLAN_PUBLIC_KEY") ?: planFile("public-key.txt")
        val planUrl = System.getenv("HEPI_PLAN_URL") ?: planFile("plan-url.txt")
        buildConfigField("String", "PLAN_KEY", "\"${planKey.replace("\"", "")}\"")
        buildConfigField("String", "PLAN_URL", "\"${planUrl.replace("\"", "")}\"")
    }
    buildFeatures { buildConfig = true }

    buildTypes {
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    lint {
        abortOnError = true
        warningsAsErrors = false
    }
}

kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }

dependencies {
    // Android has org.json built in.
    implementation(project(":core")) { exclude(group = "org.json") }
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
}
