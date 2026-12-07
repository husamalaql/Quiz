import { Capacitor } from "@capacitor/core";
import { CapacitorUpdater } from "@capgo/capacitor-updater";

const FIRST_UPDATE_CHECK_KEY = "quiz.ota.first-launch-check.v1";

/* يؤكد سلامة الحزمة الحالية ثم يفحص تحديث الواجهة مرة واحدة عند أول تشغيل متصل. */
export async function initializeOverTheAirUpdates() {
  if (!Capacitor.isNativePlatform()) return;

  try {
    await CapacitorUpdater.notifyAppReady();
  } catch (error) {
    console.warn("تعذر تأكيد جاهزية حزمة التطبيق:", error);
    return;
  }

  if (!navigator.onLine) return;

  try {
    if (localStorage.getItem(FIRST_UPDATE_CHECK_KEY) === "completed") return;

    const latest = await CapacitorUpdater.getLatest();

    if (latest.major) {
      localStorage.setItem(FIRST_UPDATE_CHECK_KEY, "completed");
      return;
    }

    if (!latest.url || !latest.version) {
      if (latest.error === "no_new_version_available" || latest.kind === "up_to_date") {
        localStorage.setItem(FIRST_UPDATE_CHECK_KEY, "completed");
      }
      return;
    }

    const bundle = await CapacitorUpdater.download({
      url: latest.url,
      version: latest.version,
      ...(latest.sessionKey ? { sessionKey: latest.sessionKey } : {}),
      ...(latest.checksum ? { checksum: latest.checksum } : {}),
      ...(latest.manifest ? { manifest: latest.manifest } : {})
    });

    await CapacitorUpdater.set({ id: bundle.id });
  } catch (error) {
    console.warn("تعذر فحص أو تنزيل تحديث التطبيق:", error);
  }
}