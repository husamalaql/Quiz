import { Capacitor } from "@capacitor/core";
import { App } from "@capacitor/app";
import { ErrorCode, LiveUpdate } from "@capawesome/capacitor-live-update";
import { checkForApkUpdate, applyApkUpdate } from "./apk-updater.js";

const OTA_MANIFEST_URL = "https://raw.githubusercontent.com/husamalaql/Quiz/main/live-update-manifest.json";
const OTA_RELEASE_PREFIX = "https://github.com/husamalaql/Quiz/releases/download/ota-latest/";

function compareVersions(left, right) {
  const a = String(left || "").split(".").map(Number);
  const b = String(right || "").split(".").map(Number);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] || 0) - (b[index] || 0);
    if (difference !== 0) return difference > 0 ? 1 : -1;
  }
  return 0;
}

/* يقرأ ملف تحديث الواجهة من GitHub Raw مع مهلة اتصال وفحص للبيانات. */
async function fetchOtaManifest() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(OTA_MANIFEST_URL + "?t=" + Date.now(), {
      cache: "no-store",
      signal: controller.signal
    });
    if (!response.ok) {
      throw new Error("تعذر التحقق من التحديث.");
    }

    const manifest = await response.json();
    if (
      typeof manifest.version !== "string" ||
      typeof manifest.bundleId !== "string" ||
      typeof manifest.url !== "string" ||
      !manifest.url.startsWith(OTA_RELEASE_PREFIX) ||
      typeof manifest.checksum !== "string" ||
      !/^[a-f0-9]{64}$/i.test(manifest.checksum)
    ) {
      throw new Error("بيانات تحديث الواجهة غير مكتملة أو غير صالحة.");
    }
    return manifest;
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error("انتهت مهلة التحقق.");
    }
    if (error instanceof TypeError) {
      throw new Error("تعذر الاتصال للتحقق من التحديث.");
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

/* يعيد قائمة الحزم المخزنة على الجهاز لتجنب تنزيل حزمة OTA أكثر من مرة. */
async function getDownloadedBundleIds() {
  const result = await LiveUpdate.getBundles();
  return Array.isArray(result.bundleIds) ? result.bundleIds : [];
}

/* يدير الفحص اليدوي وتطبيق تحديثات APK وOTA دون تنزيل قبل موافقة المستخدم. */
export function createUpdateService() {
  let pendingUpdate = null;

  return {
    async getCurrentVersion() {
      try {
        const manifest = await fetchOtaManifest();
        return manifest.version;
      } catch {
        const info = await App.getInfo();
        return info.version || "غير معروف";
      }
    },

    async checkForUpdate() {
      if (Capacitor.getPlatform() !== "android") {
        throw new Error("التحقق من التحديثات متاح في تطبيق Android فقط.");
      }
      if (!navigator.onLine) {
        throw new Error("لا يوجد اتصال بالإنترنت. اتصل بالشبكة ثم أعد التحقق.");
      }

      pendingUpdate = null;
      let apkError = null;
      let apkResult = null;

      try {
        apkResult = await checkForApkUpdate();
      } catch (error) {
        apkError = error;
      }

      let manifest;
      try {
        manifest = await fetchOtaManifest();
      } catch (error) {
        if (apkResult?.available) {
          pendingUpdate = { type: "apk", update: apkResult };
          return {
            available: true,
            type: "apk",
            version: apkResult.version,
            downloaded: apkResult.downloaded
          };
        }
        if (apkError) {
          throw new Error(
            "تعذر التحقق من تحديث APK: " + apkError.message +
            " تعذر كذلك التحقق من OTA: " + error.message
          );
        }
        throw error;
      }

      const appInfo = await App.getInfo();
      const requiresNewerApp =
        (manifest.minAppVersion &&
          compareVersions(appInfo.version, manifest.minAppVersion) < 0) ||
        (manifest.minAppBuild &&
          Number(appInfo.build || 0) < Number(manifest.minAppBuild));

      if (requiresNewerApp) {
        if (apkResult?.available) {
          pendingUpdate = { type: "apk", update: apkResult };
          return {
            available: true,
            type: "apk",
            version: apkResult.version,
            downloaded: apkResult.downloaded
          };
        }
        throw new Error(
          "يتطلب تحديث الواجهة تثبيت APK أحدث أولاً (الحد الأدنى لرقم البناء: " +
          (manifest.minAppBuild || manifest.minAppVersion) + ")."
        );
      }

      let currentBundle;
      let nextBundle;
      let downloadedBundleIds;
      try {
        await LiveUpdate.ready();
        [currentBundle, nextBundle, downloadedBundleIds] = await Promise.all([
          LiveUpdate.getCurrentBundle(),
          LiveUpdate.getNextBundle(),
          getDownloadedBundleIds()
        ]);
      } catch (error) {
        if (apkResult?.available) {
          pendingUpdate = { type: "apk", update: apkResult };
          return {
            available: true,
            type: "apk",
            version: apkResult.version,
            downloaded: apkResult.downloaded
          };
        }
        throw new Error("تعذر فحص حزمة OTA الحالية: " + (error.message || "خطأ من خدمة التحديث."));
      }

      if (currentBundle?.bundleId !== manifest.bundleId) {
        pendingUpdate = {
          type: "ota",
          manifest,
          alreadyDownloaded:
            nextBundle?.bundleId === manifest.bundleId ||
            downloadedBundleIds.includes(manifest.bundleId)
        };
        return { available: true, type: "ota", version: manifest.version };
      }

      if (apkResult?.available) {
        pendingUpdate = { type: "apk", update: apkResult };
        return {
          available: true,
          type: "apk",
          version: apkResult.version,
          downloaded: apkResult.downloaded
        };
      }

      if (apkError) {
        throw new Error("الواجهة محدثة، لكن تعذر التحقق من تحديث APK: " + apkError.message);
      }

      return { available: false };
    },

    async applyPendingUpdate() {
      if (!pendingUpdate) {
        throw new Error("تحقق من وجود تحديث أولاً.");
      }

      if (pendingUpdate.type === "apk") {
        await applyApkUpdate();
        return;
      }

      const manifest = pendingUpdate.manifest;
      try {
        if (!pendingUpdate.alreadyDownloaded) {
          try {
            await LiveUpdate.downloadBundle({
              url: manifest.url,
              bundleId: manifest.bundleId,
              checksum: manifest.checksum,
              artifactType: "zip"
            });
          } catch (error) {
            if (error.code !== ErrorCode.BundleAlreadyExists) {
              throw error;
            }

            const downloadedBundleIds = await getDownloadedBundleIds();
            if (!downloadedBundleIds.includes(manifest.bundleId)) {
              throw error;
            }
          }
        }
        await LiveUpdate.setNextBundle({ bundleId: manifest.bundleId });
        await LiveUpdate.reload();
      } catch (error) {
        throw new Error("تعذر تنزيل أو تطبيق تحديث الواجهة: " + (error.message || "خطأ غير معروف."));
      }
    }
  };
}
