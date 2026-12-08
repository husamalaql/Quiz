import { verifyPassword, createPasswordRecord } from "../security/password.js";

/* يتحقق من بيانات المدرس ويدير إعدادات كلمة المرور دون كشف التجزئة لطبقة العرض. */
export class AuthService {
  constructor(teacherRepository) {
    this.teacherRepository = teacherRepository;
  }

  async login(password) {
    if (!password) return null;

    const teachers = await this.teacherRepository.findAll();
    const matches = [];
    for (const teacher of teachers) {
      const valid = await verifyPassword(password, teacher.passwordSalt, teacher.passwordHash);
      if (valid) matches.push(teacher);
    }

    // يرفض كلمة المرور المشتركة بين أكثر من حساب حتى لا يفتح حساباً غير محدد.
    if (matches.length !== 1) return null;
    return this.#toPublicTeacher(matches[0]);
  }

  /* يحدد نوع الإدخال تلقائياً إذا كان موحداً بين الحسابات المسجلة. */
  async getPasswordType() {
    const teachers = await this.teacherRepository.findAll();
    const types = [...new Set(teachers.map((teacher) => teacher.passwordType || "text"))];
    return types.length === 1 ? types[0] : "text";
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
      passwordType: teacher.passwordType || "text"
    };
  }
}
