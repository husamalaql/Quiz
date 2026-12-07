import { Capacitor, registerPlugin } from "@capacitor/core";
import { App } from "@capacitor/app";
import { FileTransfer } from "@capacitor/file-transfer";
import { Filesystem, Directory } from "@capacitor/filesystem";
import { showToast } from "../components/toast/toast.js";
import { showDialog, updateDialogProgress, closeDialog } from "../components/dialog/dialog.js";

const QuizDevice = registerPlugin("QuizDevice");
const MANIFEST_URL = "https://raw.githubusercontent.com/husamalaql/Quiz/main/apk-update-manifest.json";
const RELEASE_PREFIX = "https://github.com/husamalaql/Quiz/releases/download/apk-latest/";
const DOWNLOAD_PATH = "updates/quiz-update.apk";

let updateInfo = null;
let fileUri = null;
let downloadComplete = false;
let downloadInProgress = false;
let progressVisible = false;
let permissionListenerReady = false;
let waitingForInstallPermission = false;

/* يقرأ Manifest تحديث APK من GitHub Raw مع مهلة وفحص سلامة بنيته. */
async function fetchManifest() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(MANIFEST_URL + "?t=" + Date.now(), {
      cache: "no-store",
      signal: controller.signal
    });
    if (!response.ok) {
      throw new Error("تعذر قراءة Manifest تحديث APK (HTTP " + response.status + ").");
    }
    const manifest = await response.json();
    validateMetadata(manifest);
    return manifest;
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error("انتهت مهلة الاتصال بملف تحديث APK.");
    }
    if (error instanceof TypeError) {
      throw new Error("تعذر الوصول إلى GitHub Raw لقراءة تحديث APK. تحقق من الإنترنت أو قيود الشبكة.");
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

/* يفحص الإصدار ويختار ملف APK المطابق لمعمارية الجهاز. */
export async function checkForApkUpdate() {
  if (Capacitor.getPlatform() !== "android") return { available: false };
  if (!navigator.onLine) throw new Error("لا يوجد اتصال بالإنترنت.");

  const manifest = await fetchManifest();
  const [appInfo, device] = await Promise.all([
    App.getInfo(),
    QuizDevice.getSupportedAbis()
  ]);
  if (Number(manifest.versionCode) <= Number(appInfo.build || 0)) {
    updateInfo = null;
    downloadComplete = false;
    return { available: false };
  }

  const abis = Array.isArray(device?.abis) ? device.abis : [];
  const asset = manifest.assets.find((item) => abis.includes(item.abi));
  if (!asset) {
    throw new Error("لا يتوفر APK متوافق مع معمارية هذا الجهاز.");
  }

  updateInfo = { ...manifest, asset };
  fileUri = (await Filesystem.getUri({
    directory: Directory.External,
    path: DOWNLOAD_PATH
  })).uri;
  downloadComplete = false;

  try {
    const existing = await Filesystem.stat({
      directory: Directory.External,
      path: DOWNLOAD_PATH
    });
    if (Number(existing.size) === Number(asset.size)) {
      try {
        await verifyDownloadedFile();
        downloadComplete = true;
        return {
          available: true,
          version: manifest.version,
          downloaded: true,
          currentVersion: appInfo.version
        };
      } catch {
        await Filesystem.deleteFile({
          directory: Directory.External,
          path: DOWNLOAD_PATH
        }).catch(() => {});
      }
    } else {
      await Filesystem.deleteFile({
        directory: Directory.External,
        path: DOWNLOAD_PATH
      }).catch(() => {});
    }
  } catch {}

  return {
    available: true,
    version: manifest.version,
    currentVersion: appInfo.version,
    downloaded: false,
    notes: manifest.releaseNotes || ""
  };
}

/* يبدأ تنزيل APK عبر خدمة Android الأصلية ثم يتحقق من بصمته قبل التثبيت. */
export async function applyApkUpdate() {
  if (!updateInfo) throw new Error("يجب التحقق من وجود تحديث APK أولاً.");
  if (downloadInProgress) throw new Error("يوجد تنزيل تحديث جارٍ بالفعل.");
  if (downloadComplete) {
    await installUpdate();
    return;
  }
  await beginDownload();
}

/* ينزّل الملف إلى مساحة التطبيق مع عرض تقدم التنزيل. */
async function beginDownload() {
  downloadInProgress = true;
  let progressListener = null;
  try {
    await Filesystem.mkdir({
      directory: Directory.External,
      path: "updates",
      recursive: true
    }).catch(() => {});
    fileUri = (await Filesystem.getUri({
      directory: Directory.External,
      path: DOWNLOAD_PATH
    })).uri;
    await Filesystem.deleteFile({
      directory: Directory.External,
      path: DOWNLOAD_PATH
    }).catch(() => {});

    progressVisible = true;
    const dialogPromise = showDialog({
      title: "تنزيل تحديث التطبيق",
      message: "جارٍ تنزيل الإصدار " + updateInfo.version + ".",
      type: "info",
      progress: 0,
      actions: [{ label: "إخفاء", value: "hide", type: "info" }]
    });
    dialogPromise.then(() => {
      progressVisible = false;
    }).catch(() => {});

    progressListener = await FileTransfer.addListener("progress", (event) => {
      const total = Number(event.contentLength || event.total || 0);
      const received = Number(event.bytes || event.loaded || 0);
      const percent = total > 0 ? Math.max(0, Math.min(99, received / total * 100)) : 0;
      if (progressVisible) updateDialogProgress(percent);
    });

    await FileTransfer.downloadFile({
      url: updateInfo.asset.downloadUrl,
      path: fileUri,
      progress: true
    });

    const downloaded = await Filesystem.stat({
      directory: Directory.External,
      path: DOWNLOAD_PATH
    });
    if (Number(downloaded.size) !== Number(updateInfo.asset.size)) {
      throw new Error("حجم ملف APK بعد التنزيل لا يطابق الحجم المنشور.");
    }

    await verifyDownloadedFile();
    downloadComplete = true;
    if (progressVisible) updateDialogProgress(100);
    closeDialog();
    progressVisible = false;
    const answer = await showDialog({
      title: "اكتمل التنزيل",
      message: "تم تنزيل التحديث والتحقق من سلامته. هل تريد تثبيته الآن؟",
      details: "الإصدار: " + updateInfo.version,
      type: "success",
      actions: [
        { label: "تثبيت", value: "install", type: "success" },
        { label: "لاحقاً", value: "later", type: "info" }
      ]
    });
    if (answer === "install") await installUpdate();
  } catch (error) {
    downloadComplete = false;
    progressVisible = false;
    closeDialog();
    await Filesystem.deleteFile({
      directory: Directory.External,
      path: DOWNLOAD_PATH
    }).catch(() => {});
    showToast("تعذر تنزيل تحديث APK: " + (error.message || "خطأ غير معروف."), "error");
  } finally {
    if (progressListener) await progressListener.remove();
    downloadInProgress = false;
  }
}

/* يتحقق من بصمة SHA-256 للملف بعد تنزيله أو عند استئناف تثبيته. */
async function verifyDownloadedFile() {
  const saved = await Filesystem.readFile({
    directory: Directory.External,
    path: DOWNLOAD_PATH
  });
  const binary = atob(saved.data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const actual = Array.from(
    new Uint8Array(digest),
    (value) => value.toString(16).padStart(2, "0")
  ).join("");
  if (actual.toLowerCase() !== updateInfo.asset.sha256.toLowerCase()) {
    throw new Error("تعذر مطابقة بصمة SHA-256 للملف.");
  }
}

/* يطلب إذن تثبيت التطبيقات عند الحاجة ثم يفتح مثبت Android الرسمي. */
async function installUpdate() {
  if (!fileUri || !downloadComplete) return;
  try {
    await ensurePermissionReturnListener();
    const permission = await QuizDevice.canInstallUnknownApps();
    if (!permission.granted) {
      const answer = await showDialog({
        title: "السماح بالتثبيت",
        message: "اسمح لتطبيق Quiz بتثبيت التطبيقات من هذا المصدر لإكمال التحديث.",
        type: "warning",
        actions: [
          { label: "فتح الإعدادات", value: "settings", type: "success" },
          { label: "إلغاء", value: "cancel", type: "info" }
        ]
      });
      if (answer === "settings") {
        waitingForInstallPermission = true;
        await QuizDevice.openInstallUnknownAppsSettings();
      }
      return;
    }
    await launchInstaller();
  } catch (error) {
    showToast("تعذر تثبيت التحديث: " + (error.message || "خطأ غير معروف."), "error");
  }
}

/* يعيد فحص إذن التثبيت بعد الرجوع من إعدادات Android. */
async function ensurePermissionReturnListener() {
  if (permissionListenerReady) return;
  await App.addListener("appStateChange", async ({ isActive }) => {
    if (!isActive || !waitingForInstallPermission) return;
    waitingForInstallPermission = false;
    try {
      const permission = await QuizDevice.canInstallUnknownApps();
      if (!permission.granted) {
        showToast("لم يتم منح إذن تثبيت التطبيقات من هذا المصدر.", "warning");
        return;
      }
      const answer = await showDialog({
        title: "تم السماح بالتثبيت",
        message: "هل تريد تثبيت التحديث الذي تم تنزيله؟",
        type: "success",
        actions: [
          { label: "تثبيت", value: "install", type: "success" },
          { label: "لاحقاً", value: "later", type: "info" }
        ]
      });
      if (answer === "install") await launchInstaller();
    } catch {
      showToast("تعذر التحقق من إذن التثبيت.", "warning");
    }
  });
  permissionListenerReady = true;
}

/* يفتح مثبت Android باستخدام FileProvider وصلاحية قراءة مؤقتة لملف APK. */
async function launchInstaller() {
  const path = decodeURIComponent(fileUri.replace(/^file:\/\//, ""));
  const result = await QuizDevice.installApk({ filePath: path });
  if (!result.completed) {
    throw new Error(result.message || "تعذر فتح مثبت Android.");
  }
  showToast("تم فتح مثبت Android لإكمال التحديث.", "success");
}

/* يتحقق من بنية Manifest ويقيد الملفات بإصدارات مستودع Quiz الرسمي. */
function validateMetadata(data) {
  if (
    !data ||
    data.appId !== "com.husam.quiz" ||
    typeof data.version !== "string" ||
    !Number.isSafeInteger(Number(data.versionCode)) ||
    !Array.isArray(data.assets) ||
    data.assets.length !== 4
  ) {
    throw new Error("بيانات تحديث APK غير صالحة.");
  }
  const seen = new Set();
  for (const item of data.assets) {
    if (
      !["arm64-v8a", "armeabi-v7a", "x86", "x86_64"].includes(item.abi) ||
      seen.has(item.abi) ||
      typeof item.downloadUrl !== "string" ||
      !item.downloadUrl.startsWith(RELEASE_PREFIX) ||
      !Number.isFinite(Number(item.size)) ||
      Number(item.size) <= 0 ||
      !/^[a-f0-9]{64}$/i.test(item.sha256 || "")
    ) {
      throw new Error("بيانات إحدى حزم APK غير صالحة.");
    }
    seen.add(item.abi);
  }
}
