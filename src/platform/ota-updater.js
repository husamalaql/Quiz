import { Capacitor } from "@capacitor/core";
import { CapacitorUpdater } from "@capgo/capacitor-updater";

/* يؤكد سلامة الحزمة الحالية ثم يفحص تحديث الواجهة مرة واحدة لكل إصدار Android أصلي. */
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
    const nativeVersion = await CapacitorUpdater.getBuiltinVersion();
    const checkKey = `quiz.ota.first-launch-check.${nativeVersion.version}`;

    if (localStorage.getItem(checkKey) === "completed") return;

    const latest = await CapacitorUpdater.getLatest();

    if (latest.major) {
      localStorage.setItem(checkKey, "completed");
      return;
    }

    if (!latest.url || !latest.version) {
      if (latest.error === "no_new_version_available" || latest.kind === "up_to_date") {
        localStorage.setItem(checkKey, "completed");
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