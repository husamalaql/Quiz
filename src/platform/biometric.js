import { Capacitor } from "@capacitor/core";
import { AccessControl, NativeBiometric } from "@capgo/capacitor-native-biometric";

const VAULT_SERVER = "quiz.local";

/* يحفظ بيانات الدخول في مخزن Android الآمن مع اشتراط البصمة للوصول إليها. */
export async function protectCredentialsWithBiometrics(username, password) {
  if (Capacitor.getPlatform() !== "android") return false;

  const availability = await NativeBiometric.isAvailable();
  if (!availability.isAvailable) return false;

  await NativeBiometric.setCredentials({
    username,
    password,
    server: VAULT_SERVER,
    accessControl: AccessControl.BIOMETRY_CURRENT_SET
  });

  return true;
}

/* يستعيد بيانات الدخول بعد نجاح المصادقة البيومترية على الجهاز. */
export async function readBiometricCredentials() {
  if (Capacitor.getPlatform() !== "android") {
    throw new Error("تسجيل البصمة متاح في تطبيق Android فقط حالياً.");
  }

  const availability = await NativeBiometric.isAvailable();
  if (!availability.isAvailable) {
    throw new Error("البصمة غير مفعلة أو غير متاحة على هذا الجهاز.");
  }

  const saved = await NativeBiometric.isCredentialsSaved({ server: VAULT_SERVER });
  if (!saved.isSaved) {
    throw new Error("سجل الدخول بكلمة المرور أولاً لتفعيل الدخول بالبصمة.");
  }

  return NativeBiometric.getSecureCredentials({
    server: VAULT_SERVER,
    reason: "تأكيد الهوية للدخول إلى التطبيق",
    title: "تسجيل الدخول",
    subtitle: "استخدم بصمة الجهاز",
    negativeButtonText: "إلغاء"
  });
}