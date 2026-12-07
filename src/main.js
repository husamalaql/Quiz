import { Capacitor } from "@capacitor/core";
import { CapacitorUpdater } from "@capgo/capacitor-updater";
import "./styles/main.css";
import { createTeacherRepository } from "./data/database/index.js";
import { showToast } from "./components/toast/toast.js";
import { startApplication } from "./app.js";
import { createUpdateService } from "./platform/update-service.js";

/* يهيئ قاعدة البيانات ويشغل التطبيق ثم يفحص OTA وتحديث APK على Android. */
async function bootstrap() {
  try {
    const teacherRepository = await createTeacherRepository();
    const updateService = createUpdateService();
    startApplication(teacherRepository, updateService);
    if (Capacitor.getPlatform() === "android") {
      try {
        await CapacitorUpdater.notifyAppReady();
      } catch (error) {
        console.error("OTA readiness notification failed:", error);
      }
    }
  } catch (error) {
    console.error("Application initialization failed:", error);
    showToast("تعذر تهيئة قاعدة البيانات. أعد تحميل الصفحة.", "error");
  }
}
bootstrap();
