import "./styles/main.css";
import { createTeacherRepository } from "./data/database/index.js";
import { showToast } from "./components/toast/toast.js";
import { startApplication } from "./app.js";
import { initializeOverTheAirUpdates } from "./platform/ota-updater.js";

/* يهيئ قاعدة البيانات ويشغل الواجهة ثم يبدأ فحص تحديث الواجهة على Android. */
async function bootstrap() {
  try {
    const teacherRepository = await createTeacherRepository();
    startApplication(teacherRepository);
    await initializeOverTheAirUpdates();
  } catch (error) {
    console.error("Application initialization failed:", error);
    showToast("تعذر تهيئة قاعدة البيانات. أعد تحميل الصفحة.", "error");
  }
}

bootstrap();