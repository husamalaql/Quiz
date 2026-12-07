import { Capacitor } from "@capacitor/core";
import { IndexedDbTeacherRepository } from "./indexeddb.js";
import { SQLiteTeacherRepository } from "./sqlite.js";
import { createPasswordRecord } from "../../domain/security/password.js";

const DEFAULT_ADMIN_NAME = "المدير";
const DEFAULT_ADMIN_PASSWORD = "1234";

/* يختار مخزن البيانات المناسب للمنصة ويجهز حساب المدير عند خلو قاعدة البيانات. */
export async function createTeacherRepository() {
  const isAndroid = Capacitor.getPlatform() === "android";
  const repository = isAndroid
    ? await SQLiteTeacherRepository.create()
    : await IndexedDbTeacherRepository.create();

  if (isAndroid) await repository.initialize();
  await seedDefaultAdmin(repository);
  return repository;
}

/* يضيف المدير مرة واحدة مع تعيين كلمة المرور الأولية إلى أربعة أرقام. */
async function seedDefaultAdmin(repository) {
  if (await repository.count() > 0) return;

  const credentials = await createPasswordRecord(DEFAULT_ADMIN_PASSWORD);
  const teacher = {
    uuid: crypto.randomUUID(),
    name: DEFAULT_ADMIN_NAME,
    phone: null,
    address: null,
    passwordType: "numeric-4",
    ...credentials,
    createdAt: new Date().toISOString()
  };

  try {
    await repository.create(teacher);
  } catch (error) {
    const existingAdmin = await repository.findByName(DEFAULT_ADMIN_NAME);
    if (!existingAdmin) throw error;
  }
}
