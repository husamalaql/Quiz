const DATABASE_NAME = "quiz-database";
const DATABASE_VERSION = 1;
const TEACHERS_STORE = "teachers";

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
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("قاعدة البيانات مشغولة في نافذة أخرى."));
    });
    return new IndexedDbTeacherRepository(database);
  }

  async count() {
    return this.#request("readonly", (store) => store.count());
  }

  async findByName(name) {
    const teacher = await this.#request("readonly", (store) => store.index("name").get(name));
    if (teacher && !teacher.passwordType) teacher.passwordType = "numeric-4";
    return teacher;
  }

  async create(teacher) {
    return this.#request("readwrite", (store) => store.add(teacher));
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

  #request(mode, createRequest) {
    return new Promise((resolve, reject) => {
      const transaction = this.database.transaction(TEACHERS_STORE, mode);
      const request = createRequest(transaction.objectStore(TEACHERS_STORE));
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
