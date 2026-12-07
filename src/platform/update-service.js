import { Capacitor } from "@capacitor/core";
import { App } from "@capacitor/app";
import { CapacitorUpdater } from "@capgo/capacitor-updater";
import { checkForApkUpdate, applyApkUpdate } from "./apk-updater.js";

/* يدير الفحص اليدوي ويفصل تحديث الواجهة OTA عن تحديث APK الأصلي. */
export function createUpdateService() {
  let pendingUpdate = null;

  return {
    async getCurrentVersion() {
      const info = await App.getInfo();
      return info.version || "غير معروف";
    },

    async checkForUpdate() {
      if (Capacitor.getPlatform() !== "android") {
        throw new Error("التحقق من التحديثات متاح في تطبيق Android فقط.");
      }
      if (!navigator.onLine) {
        throw new Error("تحقق من اتصال الإنترنت ثم أعد المحاولة.");
      }

      pendingUpdate = null;
      let otaResult = null;
      let otaError = null;

      try {
        otaResult = await CapacitorUpdater.getLatest();
        if (otaResult.url && !otaResult.breaking && !otaResult.major && !otaResult.error) {
          pendingUpdate = { type: "ota", update: otaResult };
          return { available: true, type: "ota", version: otaResult.version };
        }
        if (otaResult.error && !String(otaResult.error).toLowerCase().includes("no_new_version_available")) {
          otaError = new Error(otaResult.error);
        }
      } catch (error) {
        const message = String(error?.message || error);
        if (!message.toLowerCase().includes("no new version available")) {
          otaError = error;
        }
      }

      const apk = await checkForApkUpdate();
      if (apk?.available) {
        pendingUpdate = { type: "apk", update: apk };
        return { available: true, type: "apk", version: apk.version, downloaded: apk.downloaded };
      }

      if (otaResult?.breaking || otaResult?.major) {
        throw new Error("يتطلب هذا التحديث إصدار APK أحدث، لكن بيانات APK الجديدة غير متاحة حالياً.");
      }
      if (otaError) {
        throw new Error("تعذر التحقق من تحديث OTA: " + (otaError.message || "خطأ في الاتصال بخادم التحديث."));
      }
      return { available: false };
    },

    async applyPendingUpdate() {
      if (!pendingUpdate) throw new Error("تحقق من وجود تحديث أولاً.");
      if (pendingUpdate.type === "apk") {
        await applyApkUpdate();
        return;
      }

      const latest = pendingUpdate.update;
      const bundle = await CapacitorUpdater.download({
        url: latest.url,
        version: latest.version,
        checksum: latest.checksum,
        sessionKey: latest.sessionKey,
        manifest: latest.manifest
      });
      await CapacitorUpdater.set({ id: bundle.id });
    }
  };
}
