import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const manifestPath = resolve("android/app/src/main/AndroidManifest.xml");
const permission = '<uses-permission android:name="android.permission.USE_BIOMETRIC" />';

try {
  const manifest = await readFile(manifestPath, "utf8");

  if (manifest.includes('android.permission.USE_BIOMETRIC')) {
    console.log("إذن البصمة موجود بالفعل في AndroidManifest.xml.");
  } else {
    const applicationTag = /\s*<application\b/;
    if (!applicationTag.test(manifest)) {
      throw new Error("تعذر العثور على عنصر application في AndroidManifest.xml.");
    }

    const updatedManifest = manifest.replace(applicationTag, `\n    ${permission}\n    <application`);
    await writeFile(manifestPath, updatedManifest, "utf8");
    console.log("تم تفعيل إذن Android الخاص بالبصمة.");
  }
} catch (error) {
  console.error("تعذر تجهيز إذن البصمة:", error);
  process.exitCode = 1;
}
