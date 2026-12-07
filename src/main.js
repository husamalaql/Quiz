import { Capacitor } from "@capacitor/core";
import { CapacitorUpdater } from "@capgo/capacitor-updater";
import "./styles/main.css";
import { createTeacherRepository } from "./data/database/index.js";
import { showToast } from "./components/toast/toast.js";
import { startApplication } from "./app.js";

/* يهيئ قاعدة البيانات ويشغل التطبيق ثم يبلغ نظام OTA بسلامة بدء التشغيل. */
async function bootstrap() {
  try {
    const teacherRepository = await createTeacherRepository();
    startApplication(teacherRepository);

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
