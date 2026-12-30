plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Images, fonts and Lua sources are already embedded in the JS bundles.
val gameAssets = tasks.register<Sync>("syncGameAssets") {
    from(rootProject.file("../web")) {
        include("assets/*.js", "assets/data/data.js", "assets/fonts/*.js", "assets/sounds/*.ogg")
        include("src/lib/*.js", "src/host/*.js", "src/main.js")
    }
    into(layout.buildDirectory.dir("generated/gameAssets"))
}

android {
    namespace = "com.local.balatro"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.local.balatro"
        minSdk = 24
        targetSdk = 36
        versionCode = 6
        versionName = "1.5"
    }

    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("generated/gameAssets"))
    androidResources.noCompress += "ogg"
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

tasks.named("preBuild") { dependsOn(gameAssets) }

dependencies {
    implementation("androidx.collection:collection:1.5.0")
    implementation("androidx.activity:activity:1.10.1")
    implementation("androidx.webkit:webkit:1.15.0")
}
