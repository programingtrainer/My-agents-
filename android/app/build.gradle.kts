plugins {
 id("com.android.application")
 id("org.jetbrains.kotlin.android")
 id("org.jetbrains.kotlin.plugin.compose")
}

val configuredApiUrl = providers.gradleProperty("API_BASE_URL")
 .orElse("https://my-agents.rivosurveys.workers.dev")
 .get()

android {
 namespace = "com.myagents"
 compileSdk = 36
 defaultConfig {
  applicationId = "com.myagents"
  minSdk = 26
  targetSdk = 36
  versionCode = 1
  versionName = "0.1.0"
  buildConfigField("String", "API_BASE_URL", "\"$configuredApiUrl\"")
 }
 buildFeatures {
  compose = true
  buildConfig = true
 }
 compileOptions {
  sourceCompatibility = JavaVersion.VERSION_17
  targetCompatibility = JavaVersion.VERSION_17
 }
 kotlinOptions { jvmTarget = "17" }
}

dependencies {
 val composeBom = platform("androidx.compose:compose-bom:2025.12.00")
 implementation(composeBom)
 androidTestImplementation(composeBom)
 implementation("androidx.activity:activity-compose:1.12.1")
 implementation("androidx.compose.ui:ui")
 implementation("androidx.compose.animation:animation")
 implementation("androidx.compose.ui:ui-tooling-preview")
 implementation("androidx.compose.material3:material3")
 implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
 debugImplementation("androidx.compose.ui:ui-tooling")
}
