import { Capacitor } from "@capacitor/core";
import { SplashScreen } from "@capacitor/splash-screen";
import { LiveUpdate } from "@capawesome/capacitor-live-update";
import "./styles/main.css";
import { createTeacherRepository } from "./data/database/index.js";
import { showToast } from "./components/toast/toast.js";
import { startApplication } from "./app.js";
import { createUpdateService } from "./platform/update-service.js";

/* يؤكد جاهزية حزمة OTA قبل بدء التطبيق مع السماح بالتشغيل عند تعذر الفحص. */
async function bootstrap() {
  try {
    if (Capacitor.getPlatform() === "android") {
      try {
        const result = await LiveUpdate.ready();
        if (result?.rollback) {
          console.warn("OTA bundle rolled back to the built-in version.");
        }
      } catch (error) {
        console.error("OTA readiness confirmation failed:", error);
      }
    }

    const teacherRepository = await createTeacherRepository();
    const updateService = createUpdateService();
    startApplication(teacherRepository, updateService);
  } catch (error) {
    console.error("Application initialization failed:", error);
    showToast("تعذر تهيئة قاعدة البيانات. أعد تحميل الصفحة.", "error");
  } finally {
    if (Capacitor.getPlatform() === "android") {
      try {
        await SplashScreen.hide();
      } catch (error) {
        console.error("Splash screen could not be hidden:", error);
      }
    }
  }
}

bootstrap();
