import "./styles/main.css";
import { createTeacherRepository } from "./data/database/index.js";
import { showToast } from "./components/toast/toast.js";
import { startApplication } from "./app.js";

/* يهيئ قاعدة البيانات الخاصة بالمنصة ثم يشغل نقطة الدخول المشتركة للتطبيق. */
async function bootstrap() {
  try {
    const teacherRepository = await createTeacherRepository();
    startApplication(teacherRepository);
  } catch (error) {
    console.error("Application initialization failed:", error);
    showToast("تعذر تهيئة قاعدة البيانات. أعد تحميل الصفحة.", "error");
  }
}

bootstrap();