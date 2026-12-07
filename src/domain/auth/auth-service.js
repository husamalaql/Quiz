import { verifyPassword, createPasswordRecord } from "../security/password.js";

/* يتحقق من بيانات المدرس ويدير إعدادات كلمة المرور دون كشف التجزئة لطبقة العرض. */
export class AuthService {
  constructor(teacherRepository) {
    this.teacherRepository = teacherRepository;
  }

  async login(name, password) {
    const normalizedName = String(name ?? "").trim();
    if (!normalizedName || !password) return null;

    const teacher = await this.teacherRepository.findByName(normalizedName);
    if (!teacher) return null;

    const valid = await verifyPassword(password, teacher.passwordSalt, teacher.passwordHash);
    return valid ? this.#toPublicTeacher(teacher) : null;
  }

  /* يعيد نوع كلمة المرور المرتبط بالحساب لتجهيز واجهة تسجيل الدخول. */
  async getPasswordType(name) {
    const normalizedName = String(name ?? "").trim();
    if (!normalizedName) return "numeric-4";
    const teacher = await this.teacherRepository.findByName(normalizedName);
    return teacher?.passwordType || "numeric-4";
  }

  /* يحدّث تجزئة كلمة المرور ونوعها في معاملة قاعدة البيانات نفسها. */
  async changePassword(teacherId, password, passwordType) {
    if (!teacherId || !password || !["text", "numeric-4", "numeric-6"].includes(passwordType)) {
      throw new Error("بيانات كلمة المرور غير صالحة.");
    }
    const credentials = await createPasswordRecord(password);
    await this.teacherRepository.updatePassword(teacherId, {
      ...credentials,
      passwordType
    });
  }

  /* يستعيد حساب المدرس المرتبط بالجهاز بعد نجاح التحقق البيومتري الأصلي. */
  async loginWithBiometrics(name) {
    const normalizedName = String(name ?? "").trim();
    if (!normalizedName) return null;
    const teacher = await this.teacherRepository.findByName(normalizedName);
    return teacher ? this.#toPublicTeacher(teacher) : null;
  }

  /* يمنع تسريب تجزئة كلمة المرور وملحها إلى طبقة العرض. */
  #toPublicTeacher(teacher) {
    return {
      id: teacher.id,
      uuid: teacher.uuid,
      name: teacher.name,
      passwordType: teacher.passwordType || "numeric-4"
    };
  }
}
