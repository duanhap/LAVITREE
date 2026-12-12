plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.ptit.lavitree"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.ptit.lavitree"
        minSdk = 26
        targetSdk = 34
        versionCode = 1
        versionName = "1.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"

        // Địa chỉ Nginx của Lavitree (không gọi thẳng cổng nội bộ 5000/8000/8001).
        // Mặc định: web-portal trên máy host khi chạy emulator (docker compose map 3000:80).
        // Bản debug: http://10.0.2.2:3000/ (chỉ debug được phép HTTP, xem src/debug/res/xml/network_security_config.xml).
        // Bản release luôn HTTPS, mặc định https://lavitree.io.vn/, đổi bằng -PlavitreeReleaseApiBaseUrl=https://... (buildTypes.release).
        // Máy thật cắm cáp: `adb reverse tcp:3000 tcp:3000` rồi dùng -PlavitreeApiBaseUrl=http://localhost:3000/
        val apiBaseUrl = (project.findProperty("lavitreeApiBaseUrl") as String?) ?: "http://10.0.2.2:3000/"
        buildConfigField("String", "API_BASE_URL", "\"$apiBaseUrl\"")
        vectorDrawables {
            useSupportLibrary = true
        }
    }

    buildTypes {
        release {
            // BUG-107: bản release chỉ gọi HTTPS (network_security_config chặn HTTP). Truyền lavitreeReleaseApiBaseUrl dạng http://
            // thì dừng build ngay, không để ra một APK không kết nối được hoặc gửi mật khẩu không mã hóa.
            val releaseApiBaseUrl = (project.findProperty("lavitreeReleaseApiBaseUrl") as String?) ?: "https://lavitree.io.vn/"
            require(releaseApiBaseUrl.startsWith("https://")) {
                "Bản release phải dùng HTTPS: lavitreeReleaseApiBaseUrl=$releaseApiBaseUrl"
            }
            buildConfigField("String", "API_BASE_URL", "\"$releaseApiBaseUrl\"")
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    composeOptions {
        kotlinCompilerExtensionVersion = "1.5.11"
    }
    testOptions {
        // Unit test ViewModel trên JVM: lớp android.* chưa giả lập trả giá trị mặc định thay vì ném lỗi "not mocked"
        unitTests.isReturnDefaultValues = true
    }
    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.7.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.7.0")
    implementation("androidx.activity:activity-compose:1.9.0")

    // Jetpack Compose BOM & Material3
    val composeBom = platform("androidx.compose:compose-bom:2024.04.01")
    implementation(composeBom)
    androidTestImplementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.navigation:navigation-compose:2.7.7")

    // Image loading (Coil)
    implementation("io.coil-kt:coil-compose:2.6.0")

    // Networking (Retrofit & OkHttp + SSE)
    implementation("com.squareup.retrofit2:retrofit:2.11.0")
    implementation("com.squareup.retrofit2:converter-gson:2.11.0")
    implementation("com.squareup.okhttp3:logging-interceptor:4.12.0")
    implementation("com.squareup.okhttp3:okhttp-sse:4.12.0")

    // CameraX (Lavitree Leaf Capture & Viewfinder)
    val cameraxVersion = "1.3.3"
    implementation("androidx.camera:camera-core:$cameraxVersion")
    implementation("androidx.camera:camera-camera2:$cameraxVersion")
    implementation("androidx.camera:camera-lifecycle:$cameraxVersion")
    implementation("androidx.camera:camera-view:$cameraxVersion")

    // ExifInterface (BUG-58: EXIF orientation fix)
    implementation("androidx.exifinterface:exifinterface:1.3.7")

    // Coroutines
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.0")

    // Unit Testing (JVM)
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.8.0")
    testImplementation("com.squareup.okhttp3:mockwebserver:4.12.0")

    debugImplementation("androidx.compose.ui:ui-tooling")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}
