import { Capacitor, registerPlugin } from "@capacitor/core";

const QuizBiometric = registerPlugin("QuizBiometric");

/* يتحقق من توفر المصادقة البيومترية القوية على جهاز Android. */
export async function isBiometricAvailable() {
  if (Capacitor.getPlatform() !== "android") return false;

  const result = await QuizBiometric.isAvailable();
  return result?.available === true;
}

/* يعرض نافذة Android الأصلية ولا يتابع إلا بعد نجاح التحقق بالبصمة. */
export async function authenticateWithBiometrics() {
  if (Capacitor.getPlatform() !== "android") {
    throw new Error("الدخول بالبصمة متاح في تطبيق Android فقط.");
  }

  const result = await QuizBiometric.authenticate();
  if (result?.authenticated !== true) {
    throw new Error("لم يكتمل التحقق بالبصمة.");
  }

  return true;
}
