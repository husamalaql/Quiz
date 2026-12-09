const DATABASE_NAME = "quiz-database";
const DATABASE_VERSION = 3;
const TEACHERS_STORE = "teachers";
const EDUCATION_STORE = "education_details";
const TEMPLATES_STORE = "templates";

/* ينشئ قاعدة بيانات المتصفح وفهرساً فريداً لاسم المدرس المستخدم في تسجيل الدخول. */
export class IndexedDbTeacherRepository {
  constructor(database) {
    this.database = database;
  }

  static async create() {
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(TEACHERS_STORE)) {
          const store = db.createObjectStore(TEACHERS_STORE, { keyPath: "id", autoIncrement: true });
          store.createIndex("uuid", "uuid", { unique: true });
          store.createIndex("name", "name", { unique: true });
        }
        if (!db.objectStoreNames.contains(EDUCATION_STORE)) {
          db.createObjectStore(EDUCATION_STORE, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(TEMPLATES_STORE)) {
          db.createObjectStore(TEMPLATES_STORE, { keyPath: "id" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("قاعدة البيانات مشغولة في نافذة أخرى."));
    });
    return new IndexedDbTeacherRepository(database);
  }

  async count() {
    return this.#request("readonly", TEACHERS_STORE, (store) => store.count());
  }

  async findByName(name) {
    const teacher = await this.#request("readonly", TEACHERS_STORE, (store) => store.index("name").get(name));
    if (teacher && !teacher.passwordType) teacher.passwordType = "text";
    return teacher;
  }

  /* يعيد الحسابات المسجلة للتحقق من كلمة المرور دون إدخال اسم المستخدم. */
  async findAll() {
    const teachers = await this.#request("readonly", TEACHERS_STORE, (store) => store.getAll());
    return teachers.map((teacher) => ({
      ...teacher,
      passwordType: teacher.passwordType || "text"
    }));
  }

  async create(teacher) {
    return this.#request("readwrite", TEACHERS_STORE, (store) => store.add(teacher));
  }

  /* يحدث بيانات كلمة المرور ونوعها معاً داخل معاملة واحدة. */
  async updatePassword(id, credentials) {
    return new Promise((resolve, reject) => {
      const transaction = this.database.transaction(TEACHERS_STORE, "readwrite");
      const store = transaction.objectStore(TEACHERS_STORE);
      const request = store.get(id);
      let missing = false;
      request.onsuccess = () => {
        if (!request.result) {
          missing = true;
          transaction.abort();
          return;
        }
        store.put({ ...request.result, ...credentials });
      };
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("تعذر تحديث كلمة المرور."));
      transaction.onabort = () => reject(missing
        ? new Error("لم يتم العثور على حساب المستخدم لتحديث كلمة المرور.")
        : transaction.error ?? new Error("تم إلغاء تحديث كلمة المرور."));
    });
  }

  /* يقرأ بيانات جهة التعليم أو يحدث سجلها الوحيد دون التأثير على حسابات المدرسين. */
  async getEducationDetails() {
    return (await this.#request("readonly", EDUCATION_STORE, (store) => store.get("default"))) || null;
  }

  async saveEducationDetails(details) {
    return this.#request("readwrite", EDUCATION_STORE, (store) => store.put({ id: "default", ...details, updatedAt: new Date().toISOString() }));
  }

  /* يعيد القوالب المحفوظة مرتبة من الأحدث إلى الأقدم. */
  async getTemplates() {
    const templates = await this.#request("readonly", TEMPLATES_STORE, (store) => store.getAll());
    return templates.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  }

  /* يحفظ بيانات القالب أو يحدثها باستخدام معرف ثابت داخل مخزن مستقل. */
  async saveTemplate(template) {
    const record = {
      ...template,
      margins: { ...template.margins },
      updatedAt: new Date().toISOString()
    };
    return this.#request("readwrite", TEMPLATES_STORE, (store) => store.put(record));
  }

  /* يحذف قالب الاختبار المحدد من مخزن القوالب المحلي. */
  async deleteTemplate(id) {
    return this.#request("readwrite", TEMPLATES_STORE, (store) => store.delete(id));
  }

  #request(mode, storeName, createRequest) {
    return new Promise((resolve, reject) => {
      const transaction = this.database.transaction(storeName, mode);
      const request = createRequest(transaction.objectStore(storeName));
      let result;
      let settled = false;
      request.onsuccess = () => { result = request.result; };
      request.onerror = () => {
        if (settled) return;
        settled = true;
        reject(request.error ?? new Error("تعذر تنفيذ طلب قاعدة البيانات."));
      };
      transaction.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve(result);
      };
      transaction.onerror = () => {
        if (settled) return;
        settled = true;
        reject(transaction.error ?? new Error("تعذر تنفيذ المعاملة."));
      };
      transaction.onabort = () => {
        if (settled) return;
        settled = true;
        reject(transaction.error ?? new Error("تم إلغاء المعاملة."));
      };
    });
  }
}
