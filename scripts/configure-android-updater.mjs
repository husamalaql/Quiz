import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

/* يجهز إذن تثبيت APK ومزود الملفات وجسر قراءة معمارية الجهاز في Android. */
const manifestPath = resolve("android/app/src/main/AndroidManifest.xml");
const activityPath = resolve("android/app/src/main/java/com/husam/quiz/MainActivity.java");
const pluginPath = resolve("android/app/src/main/java/com/husam/quiz/QuizDevicePlugin.java");
const pathsPath = resolve("android/app/src/main/res/xml/file_paths.xml");

let manifest = await readFile(manifestPath, "utf8");
if (!manifest.includes("android.permission.REQUEST_INSTALL_PACKAGES")) {
  manifest = manifest.replace(/\s*<application\b/, '\n    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n    <application');
}
if (!manifest.includes("androidx.core.content.FileProvider")) {
  manifest = manifest.replace(/<\/application>/, '    <provider android:name="androidx.core.content.FileProvider" android:authorities="${applicationId}.fileprovider" android:exported="false" android:grantUriPermissions="true"><meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/file_paths" /></provider>\n  </application>');
}
await writeFile(manifestPath, manifest, "utf8");

const source = await readFile(activityPath, "utf8");
const packageName = source.match(/^package\s+([\w.]+);/m)?.[1];
if (!packageName) throw new Error("تعذر تحديد package من MainActivity.java.");

await writeFile(activityPath, [
  "package " + packageName + ";", "",
  "import android.os.Bundle;",
  "import com.getcapacitor.BridgeActivity;", "",
  "/* يهيئ جسر Capacitor ويسجل خدمة قراءة معمارية المعالج. */",
  "public class MainActivity extends BridgeActivity {",
  "    @Override",
  "    public void onCreate(Bundle savedInstanceState) {",
  "        registerPlugin(QuizDevicePlugin.class);",
  "        super.onCreate(savedInstanceState);",
  "    }",
  "}", ""
].join("\n"), "utf8");

await writeFile(pluginPath, [
  "package " + packageName + ";", "",
  "import android.os.Build;",
  "import com.getcapacitor.JSArray;",
  "import com.getcapacitor.JSObject;",
  "import com.getcapacitor.Plugin;",
  "import com.getcapacitor.PluginCall;",
  "import com.getcapacitor.PluginMethod;",
  "import com.getcapacitor.annotation.CapacitorPlugin;", "",
  "/* يعيد معماريات Android المدعومة لاختيار ملف APK المتوافق مع الجهاز. */",
  '@CapacitorPlugin(name = "QuizDevice")',
  "public class QuizDevicePlugin extends Plugin {",
  "    @PluginMethod",
  "    public void getSupportedAbis(PluginCall call) {",
  "        JSArray abis = new JSArray();",
  "        for (String abi : Build.SUPPORTED_ABIS) abis.put(abi);",
  "        JSObject result = new JSObject();",
  '        result.put("abis", abis);',
  "        call.resolve(result);",
  "    }",
  "}", ""
].join("\n"), "utf8");

await mkdir(dirname(pathsPath), { recursive: true });
await writeFile(pathsPath, [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<paths xmlns:android="http://schemas.android.com/apk/res/android">',
  '  <files-path name="files" path="." />',
  '  <cache-path name="cache" path="." />',
  '  <external-files-path name="external_files" path="." />',
  '  <external-cache-path name="external_cache" path="." />',
  '</paths>', ''
].join("\n"), "utf8");

console.log("تم تجهيز صلاحيات تثبيت APK وجسر قراءة معمارية الجهاز.");
