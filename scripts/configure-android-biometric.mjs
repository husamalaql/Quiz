import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";

/* يربط إضافة البصمة الأصلية بتطبيق Capacitor ويضيف مكتبة AndroidX المطلوبة. */
const activityPath = "android/app/src/main/java/com/husam/quiz/MainActivity.java";
const gradlePath = "android/app/build.gradle";
const pluginSource = "native/android/QuizBiometricPlugin.java";
const pluginTarget = "android/app/src/main/java/com/husam/quiz/QuizBiometricPlugin.java";

await mkdir("android/app/src/main/java/com/husam/quiz", { recursive: true });
await copyFile(pluginSource, pluginTarget);

let activity = await readFile(activityPath, "utf8");
if (!activity.includes("registerPlugin(QuizBiometricPlugin.class);")) {
  const registration = "registerPlugin(QuizDevicePlugin.class);";
  if (!activity.includes(registration)) {
    throw new Error("تعذر العثور على نقطة تسجيل إضافة QuizDevice في MainActivity.java.");
  }
  activity = activity.replace(registration, registration + "\n        registerPlugin(QuizBiometricPlugin.class);");
  await writeFile(activityPath, activity, "utf8");
}

let gradle = await readFile(gradlePath, "utf8");
if (!gradle.includes("androidx.biometric:biometric:")) {
  if (!/^dependencies\s*\{/m.test(gradle)) {
    throw new Error("تعذر العثور على كتلة dependencies لإضافة AndroidX Biometric.");
  }
  gradle = gradle.replace(
    /^dependencies\s*\{/m,
    (match) => match + '\n    implementation "androidx.biometric:biometric:1.1.0"'
  );
  await writeFile(gradlePath, gradle, "utf8");
}

console.log("تم تسجيل إضافة QuizBiometric وتجهيز مكتبة AndroidX Biometric.");
