import { verifyPassword } from "../security/password.js";

/* يتحقق من اسم المدرس وكلمة المرور بالاعتماد على مستودع البيانات المختار للمنصة. */
export class AuthService {
  constructor(teacherRepository) {
    this.teacherRepository = teacherRepository;
  }

  async login(name, password) {
    const normalizedName = name.trim();
    if (!normalizedName || !password) return null;

    const teacher = await this.teacherRepository.findByName(normalizedName);
    if (!teacher) return null;

    const valid = await verifyPassword(
      password,
      teacher.passwordSalt,
      teacher.passwordHash
    );

    if (!valid) return null;

    return this.#toPublicTeacher(teacher);
  }

  /* يستعيد حساب المدرس المرتبط بالجهاز بعد نجاح التحقق البيومتري الأصلي. */
  async loginWithBiometrics(name) {
    const normalizedName = String(name ?? "").trim();
    if (!normalizedName) return null;

    const teacher = await this.teacherRepository.findByName(normalizedName);
    if (!teacher) return null;

    return this.#toPublicTeacher(teacher);
  }

  /* يمنع تسريب تجزئة كلمة المرور وملحها إلى طبقة العرض. */
  #toPublicTeacher(teacher) {
    return {
      id: teacher.id,
      uuid: teacher.uuid,
      name: teacher.name
    };
  }
}