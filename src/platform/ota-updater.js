import { Capacitor } from "@capacitor/core";
import { CapacitorUpdater } from "@capgo/capacitor-updater";

/* يؤكد سلامة الحزمة الحالية ويفحص تحديثات الواجهة عند كل تشغيل متصل. */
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
    const latest = await CapacitorUpdater.getLatest();

    if (latest.major || !latest.url || !latest.version) return;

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