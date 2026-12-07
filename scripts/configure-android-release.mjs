import { readFile, writeFile } from "node:fs/promises";

// يضبط إعدادات نسخة Android الإنتاجية ويحدد معماريات ملفات APK الناتجة.
const gradlePath = "android/app/build.gradle";
const appVersion = process.env.APP_VERSION;
const versionCode = Number(process.env.ANDROID_VERSION_CODE);

if (!appVersion || !Number.isSafeInteger(versionCode) || versionCode < 1) {
  throw new Error("يجب توفير APP_VERSION وANDROID_VERSION_CODE بقيم صحيحة.");
}

let gradle = await readFile(gradlePath, "utf8");

// يضيف مكتبة التعليقات التوضيحية التي تحتاجها مكتبة Tink أثناء تصغير إصدار Release.
if (!gradle.includes("com.google.code.findbugs:jsr305")) {
  if (!/^dependencies\\s*\\{/m.test(gradle)) {
    throw new Error("لم يتم العثور على كتلة dependencies لإضافة مكتبة JSR-305.");
  }
  gradle = gradle.replace(
    /^dependencies\\s*\\{/m,
    (block) => block + "\\n    implementation 'com.google.code.findbugs:jsr305:3.0.2'"
  );
}

if (!/versionCode\s+\d+/.test(gradle) || !/versionName\s+"[^"]+"/.test(gradle)) {
  throw new Error("لم يتم العثور على versionCode أو versionName في إعدادات Gradle.");
}

gradle = gradle
  .replace(/versionCode\s+\d+/, "versionCode " + versionCode)
  .replace(/versionName\s+"[^"]+"/, 'versionName "' + appVersion + '"');

const releaseConfig = [
  "",
  "// إعداد توقيع الإصدار وتقسيم ملفات APK حسب معمارية المعالج.",
  "android {",
  "    signingConfigs {",
  "        release {",
  '            storeFile file("quiz-release.jks")',
  '            storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")',
  '            keyAlias System.getenv("ANDROID_KEY_ALIAS")',
  '            keyPassword System.getenv("ANDROID_KEY_PASSWORD")',
  "        }",
  "    }",
  "",
  "    buildTypes {",
  "        release {",
  "            signingConfig signingConfigs.release",
  "            minifyEnabled true",
  "            shrinkResources true",
  '            proguardFiles getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro"',
  "        }",
  "    }",
  "",
  "    splits {",
  "        abi {",
  "            enable true",
  "            reset()",
  '            include "arm64-v8a", "armeabi-v7a", "x86", "x86_64"',
  "            universalApk false",
  "        }",
  "    }",
  "}",
  ""
].join("\n");

if (gradle.includes("signingConfigs") || gradle.includes("splits {")) {
  throw new Error("إعدادات التوقيع أو تقسيم ABI موجودة مسبقاً؛ أوقف البناء لتجنب تكرار الإعدادات.");
}

await writeFile(gradlePath, gradle + releaseConfig, "utf8");
console.log("تم إعداد إصدار Android " + appVersion + " برقم بناء " + versionCode + ".");
