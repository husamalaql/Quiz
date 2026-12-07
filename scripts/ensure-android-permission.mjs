import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const manifestPath = resolve("android/app/src/main/AndroidManifest.xml");
const permissions = [
  'android.permission.USE_BIOMETRIC',
  'android.permission.CAMERA',
  'android.permission.VIBRATE'
];

try {
  let manifest = await readFile(manifestPath, "utf8");
  const applicationTag = /\s*<application\b/;

  if (!applicationTag.test(manifest)) {
    throw new Error("تعذر العثور على عنصر application في AndroidManifest.xml.");
  }

  for (const permissionName of permissions) {
    if (manifest.includes(permissionName)) {
      console.log("إذن Android موجود بالفعل: " + permissionName);
      continue;
    }

    const permissionTag = '    <uses-permission android:name="' + permissionName + '" />';
    manifest = manifest.replace(applicationTag, "\n" + permissionTag + "\n    <application");
    console.log("تم تفعيل إذن Android: " + permissionName);
  }

  await writeFile(manifestPath, manifest, "utf8");
} catch (error) {
  console.error("تعذر تجهيز أذونات Android:", error);
  process.exitCode = 1;
}