import { Capacitor, registerPlugin } from "@capacitor/core";
import { App } from "@capacitor/app";
import { Filesystem, Directory } from "@capacitor/filesystem";
import { CapacitorDownloader } from "@capgo/capacitor-downloader";
import { showToast } from "../components/toast/toast.js";
import { showDialog, updateDialogProgress, closeDialog } from "../components/dialog/dialog.js";

const QuizDevice = registerPlugin("QuizDevice");
const METADATA_URL = "https://github.com/husamalaql/Quiz/releases/download/apk-latest/update.json";
const DOWNLOAD_ID = "quiz-apk-update";
const DOWNLOAD_PATH = "updates/quiz-update.apk";
let activeId = null;
let downloadRequestId = DOWNLOAD_ID;
let updateInfo = null;
let fileUri = null;
let listenersReady = false;
let progressVisible = false;
let downloadComplete = false;
let waitingForInstallPermission = false;
let permissionListenerReady = false;

/* يفحص بيانات APK دون بدء التنزيل حتى يطلب المستخدم تطبيق التحديث. */
export async function checkForApkUpdate() {
  if (Capacitor.getPlatform() !== "android") return null;
  if (!navigator.onLine) throw new Error("تحقق من اتصال الإنترنت ثم أعد المحاولة.");

  const response = await fetch(METADATA_URL, { cache: "no-store" });
  if (!response.ok) throw new Error("تعذر قراءة بيانات إصدار APK.");
  const metadata = await response.json();
  validateMetadata(metadata);
  const installed = await App.getInfo();
  if (Number(metadata.versionCode) <= Number(installed.build || 0)) {
    updateInfo = null;
    downloadComplete = false;
    return null;
  }

  const device = await QuizDevice.getSupportedAbis();
  const asset = metadata.assets.find((item) => device.abis.includes(item.abi));
  if (!asset) throw new Error("لا يتوفر APK متوافق مع معمارية هذا الجهاز.");

  updateInfo = { ...metadata, asset };
  fileUri = (await Filesystem.getUri({ directory: Directory.External, path: DOWNLOAD_PATH })).uri;
  downloadComplete = false;
  try {
    const existing = await Filesystem.stat({ directory: Directory.External, path: DOWNLOAD_PATH });
    if (Number(existing.size) === Number(asset.size)) {
      try {
        await verifyDownloadedFile();
        downloadComplete = true;
        return { available: true, version: metadata.version, downloaded: true };
      } catch {
        await Filesystem.deleteFile({ directory: Directory.External, path: DOWNLOAD_PATH });
      }
    } else {
      await Filesystem.deleteFile({ directory: Directory.External, path: DOWNLOAD_PATH });
    }
  } catch {}
  return { available: true, version: metadata.version, downloaded: false };
}

/* يبدأ تنزيل APK أو يفتح مثبت Android إذا كان الملف قد نُزّل مسبقاً. */
export async function applyApkUpdate() {
  if (!updateInfo) throw new Error("يجب التحقق من وجود تحديث APK أولاً.");
  if (downloadComplete) {
    await installUpdate();
    return;
  }
  await beginDownload();
}

/* يبدأ التنزيل الأصلي الذي يستمر عند تصغير التطبيق أو إخفاء نافذة التقدم. */
async function beginDownload() {
  if (!updateInfo || activeId) return;
  try {
    await prepareListeners();
    downloadRequestId = DOWNLOAD_ID + "-" + updateInfo.versionCode + "-" + Date.now();
    await Filesystem.mkdir({ directory: Directory.External, path: "updates", recursive: true }).catch(() => {});
    fileUri = (await Filesystem.getUri({ directory: Directory.External, path: DOWNLOAD_PATH })).uri;
    await Filesystem.deleteFile({ directory: Directory.External, path: DOWNLOAD_PATH }).catch(() => {});
    downloadComplete = false;
    progressVisible = true;

    const dialogPromise = showDialog({
      title: "تنزيل تحديث التطبيق",
      message: "جارٍ تنزيل الإصدار " + updateInfo.version + ". يمكنك المتابعة وسيستمر التنزيل في الخلفية.",
      type: "info",
      progress: 0,
      actions: [
        { label: "متابعة", value: "continue", type: "success" },
        { label: "إلغاء", value: "cancel", type: "danger" }
      ]
    });
    const task = await CapacitorDownloader.download({
      id: downloadRequestId,
      url: updateInfo.asset.downloadUrl,
      destination: fileUri,
      notification: "progress",
      priority: "high"
    });
    if (!downloadComplete) activeId = task.id;
    const result = await dialogPromise;
    if (result === "cancel") {
      const confirm = await showDialog({
        title: "إلغاء التنزيل",
        message: "هل تريد إلغاء تنزيل التحديث؟",
        type: "warning",
        actions: [
          { label: "إلغاء التنزيل", value: "stop", type: "danger" },
          { label: "متابعة التنزيل", value: "continue", type: "success" }
        ]
      });
      if (confirm === "stop") {
        await cancelDownload();
        return;
      }
    }
    progressVisible = false;
    if (task.state === "DONE" && !downloadComplete) await handleCompleted({ id: task.id });
    if (task.state === "ERROR") handleFailed({ id: task.id, error: "فشل التنزيل." });
  } catch (error) {
    activeId = null;
    progressVisible = false;
    closeDialog();
    showToast("تعذر بدء تنزيل التحديث: " + (error.message || "خطأ غير معروف"), "error");
  }
}

/* يربط أحداث تقدم التنزيل واكتماله وفشله مرة واحدة. */
async function prepareListeners() {
  if (listenersReady) return;
  await CapacitorDownloader.addListener("downloadProgress", (event) => {
    if (event.id !== activeId && event.id !== downloadRequestId) return;
    const percent = Number(event.progress || 0);
    if (progressVisible) updateDialogProgress(percent);
  });
  await CapacitorDownloader.addListener("downloadCompleted", handleCompleted);
  await CapacitorDownloader.addListener("downloadFailed", handleFailed);
  listenersReady = true;
}

/* يعرض سؤال التثبيت بعد اكتمال التنزيل ويحتفظ بالملف عند التأجيل. */
async function handleCompleted(event) {
  if ((event.id !== activeId && event.id !== downloadRequestId) || downloadComplete) return;
  try {
    await verifyDownloadedFile();
  } catch (error) {
    activeId = null;
    progressVisible = false;
    closeDialog();
    await Filesystem.deleteFile({ directory: Directory.External, path: DOWNLOAD_PATH }).catch(() => {});
    showToast("فشل التحقق من سلامة ملف التحديث: " + (error.message || "بصمة الملف غير مطابقة."), "error");
    return;
  }
  downloadComplete = true;
  activeId = null;
  progressVisible = false;
  closeDialog();
  const answer = await showDialog({
    title: "اكتمل التنزيل",
    message: "تم تنزيل التحديث. هل تريد التثبيت الآن؟",
    details: "الإصدار: " + updateInfo.version + "\nالحجم: " + formatBytes(updateInfo.asset.size),
    type: "success",
    actions: [
      { label: "تثبيت", value: "install", type: "success" },
      { label: "إلغاء", value: "later", type: "info" }
    ]
  });
  if (answer === "install") {
    await installUpdate();
    return;
  }
  const later = await showDialog({
    title: "تأجيل التحديث",
    message: "هل أنت متأكد من تجاهل التحديث حالياً والتحديث لاحقاً؟",
    type: "warning",
    actions: [
      { label: "تثبيت", value: "install", type: "success" },
      { label: "لاحقاً", value: "later", type: "info" }
    ]
  });
  if (later === "install") await installUpdate();
}

/* يعرض خطأ التنزيل دون حذف بيانات التطبيق أو ملف الإصدار الحالي. */
function handleFailed(event) {
  if (event.id !== activeId && event.id !== downloadRequestId) return;
  activeId = null;
  progressVisible = false;
  closeDialog();
  showToast("فشل تنزيل التحديث: " + (event.error || "تحقق من اتصال الإنترنت."), "error");
}

/* يطلب إذن Android عند الحاجة ثم يفتح مثبت الحزم الرسمي للمستخدم. */
async function installUpdate() {
  if (!fileUri || !downloadComplete) return;
  try {
    await ensurePermissionReturnListener();
    const permission = await QuizDevice.canInstallUnknownApps();
    if (!permission.granted) {
      const answer = await showDialog({
        title: "السماح بالتثبيت",
        message: "يتطلب تثبيت التحديث السماح لهذا التطبيق بتثبيت التطبيقات من هذا المصدر.",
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
    showToast("تعذر تثبيت التحديث: " + (error.message || "خطأ غير معروف"), "error");
  }
}

/* يعيد فحص إذن التثبيت عند الرجوع من إعدادات Android ثم يعرض خطوة التثبيت. */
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
    } catch (error) {
      showToast("تعذر التحقق من إذن التثبيت.", "warning");
    }
  });
  permissionListenerReady = true;
}

/* يفتح مثبت Android باستخدام FileProvider وصلاحية قراءة مؤقتة لملف APK. */
async function launchInstaller() {
  const path = decodeURIComponent(fileUri.replace(/^file:\/\//, ""));
  const result = await QuizDevice.installApk({ filePath: path });
  if (!result.completed) throw new Error(result.message || "تعذر فتح مثبت Android.");
  showToast("تم فتح مثبت Android لإكمال التحديث.", "success");
}

/* يلغي التنزيل بعد موافقة المستخدم ويحذف الملف الجزئي فقط. */
async function cancelDownload() {
  if (activeId) await CapacitorDownloader.stop({ id: activeId }).catch(() => {});
  activeId = null;
  downloadComplete = false;
  progressVisible = false;
  closeDialog();
  await Filesystem.deleteFile({ directory: Directory.External, path: DOWNLOAD_PATH }).catch(() => {});
  showToast("تم إلغاء تنزيل التحديث.", "info");
}

/* يتحقق من بنية البيانات ويقيد التنزيل بروابط إصدارات المستودع الرسمي. */
function validateMetadata(data) {
  if (!data || data.appId !== "com.husam.quiz" || typeof data.version !== "string" ||
      !Number.isSafeInteger(Number(data.versionCode)) || !Array.isArray(data.assets) || data.assets.length !== 4) {
    throw new Error("بيانات تحديث APK غير صالحة.");
  }
  for (const item of data.assets) {
    if (!["arm64-v8a", "armeabi-v7a", "x86", "x86_64"].includes(item.abi) ||
        typeof item.downloadUrl !== "string" ||
        !item.downloadUrl.startsWith("https://github.com/husamalaql/Quiz/releases/download/apk-latest/") ||
        !Number.isFinite(Number(item.size)) || !/^[a-f0-9]{64}$/i.test(item.sha256 || "")) throw new Error("بيانات ملف APK غير صالحة.");
  }
}

/* يعرض حجم الملف بوحدة مناسبة للقراءة. */
function formatBytes(value) {
  const size = Number(value) || 0;
  return size < 1048576 ? Math.max(1, Math.round(size / 1024)) + " KB" : (size / 1048576).toFixed(2) + " MB";
}

/* يتحقق من بصمة SHA-256 للملف بعد التنزيل وقبل إتاحة التثبيت. */
async function verifyDownloadedFile() {
  const saved = await Filesystem.readFile({ directory: Directory.External, path: DOWNLOAD_PATH });
  const binary = atob(saved.data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const actual = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
  if (actual.toLowerCase() !== updateInfo.asset.sha256.toLowerCase()) {
    throw new Error("تعذر مطابقة بصمة SHA-256 للملف.");
  }
}
