import { Capacitor } from "@capacitor/core";
import { Camera } from "@capacitor/camera";
import { SplashScreen } from "@capacitor/splash-screen";
import { LiveUpdate } from "@capawesome/capacitor-live-update";
import "./styles/main.css";
import { createTeacherRepository } from "./data/database/index.js";
import { showToast } from "./components/toast/toast.js";
import { startApplication } from "./app.js";
import { createUpdateService } from "./platform/update-service.js";

const CAMERA_PERMISSION_REQUESTED_KEY = "quiz.camera.permission-requested";

/* يطلب إذن الكاميرا مرة واحدة عند أول تشغيل لتطبيق Android. */
async function requestCameraPermissionOnFirstLaunch() {
  if (
    Capacitor.getPlatform() !== "android" ||
    localStorage.getItem(CAMERA_PERMISSION_REQUESTED_KEY) === "1"
  ) {
    return;
  }

  await Camera.requestPermissions({ permissions: ["camera"] });
  localStorage.setItem(CAMERA_PERMISSION_REQUESTED_KEY, "1");
}

/* يؤكد جاهزية حزمة OTA ويهيئ التطبيق مع السماح بالتشغيل عند تعذر الفحص. */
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

      try {
        await requestCameraPermissionOnFirstLaunch();
      } catch (error) {
        console.error("Camera permission request failed:", error);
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