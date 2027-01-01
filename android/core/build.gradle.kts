// Hepi's brain for Android, in plain Kotlin: the agent loop, tools, safety rules and AI clients.
// No Android code here, so it's tested on any computer with `gradle :core:test`.
plugins {
    id("org.jetbrains.kotlin.jvm")
}

// Built with whatever JDK is installed (17 or newer), as Java 17 bytecode for Android.
java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}
kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }

dependencies {
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.11.0")
    // Android has org.json built in; the app module leaves this out.
    implementation("org.json:json:20251224")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.11.0")
}
