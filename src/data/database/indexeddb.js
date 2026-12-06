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
          const store = db.createObjectStore(TEACHERS_STORE, {
            keyPath: "id",
            autoIncrement: true
          });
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
    return this.#request("readonly", (store) => store.index("name").get(name));
  }

  async create(teacher) {
    return this.#request("readwrite", (store) => store.add(teacher));
  }

  #request(mode, createRequest) {
    return new Promise((resolve, reject) => {
      const transaction = this.database.transaction(TEACHERS_STORE, mode);
      const request = createRequest(transaction.objectStore(TEACHERS_STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      transaction.onabort = () => reject(transaction.error ?? new Error("تعذر تنفيذ العملية."));
    });
  }
}