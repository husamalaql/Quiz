import { CapacitorSQLite, SQLiteConnection } from "@capacitor-community/sqlite";

const DATABASE_NAME = "quiz";
let connectionPromise;

/* يستعيد اتصال SQLite القائم أو ينشئه، ثم يجهز جدول المدرسين وبيانات نوع كلمة المرور. */
export class SQLiteTeacherRepository {
  constructor(database) {
    this.database = database;
  }

  static async create() {
    if (!connectionPromise) {
      connectionPromise = (async () => {
        const sqlite = new SQLiteConnection(CapacitorSQLite);
        await sqlite.checkConnectionsConsistency();
        const existing = await sqlite.isConnection(DATABASE_NAME, false);
        const database = existing.result
          ? await sqlite.retrieveConnection(DATABASE_NAME, false)
          : await sqlite.createConnection(DATABASE_NAME, false, "no-encryption", 1, false);
        const opened = await database.isDBOpen();
        if (!opened.result) await database.open();
        return new SQLiteTeacherRepository(database);
      })().catch((error) => {
        connectionPromise = undefined;
        throw error;
      });
    }
    return connectionPromise;
  }

  async initialize() {
    await this.database.execute(`
      CREATE TABLE IF NOT EXISTS teachers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uuid TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL UNIQUE,
        phone TEXT NULL,
        address TEXT NULL,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        password_type TEXT NOT NULL DEFAULT 'numeric-4',
        created_at TEXT NOT NULL
      );
    `);

    const columns = await this.database.query("PRAGMA table_info(teachers)");
    const hasPasswordType = (columns.values || []).some((column) => column.name === "password_type");
    if (!hasPasswordType) {
      await this.database.execute(
        "ALTER TABLE teachers ADD COLUMN password_type TEXT NOT NULL DEFAULT 'numeric-4'"
      );
    }
    await this.database.execute("CREATE INDEX IF NOT EXISTS idx_teachers_name ON teachers(name)");
  }

  async count() {
    const result = await this.database.query("SELECT COUNT(*) AS total FROM teachers");
    return Number(result.values?.[0]?.total ?? 0);
  }

  async findByName(name) {
    const result = await this.database.query(
      "SELECT id, uuid, name, phone, address, password_hash, password_salt, password_type FROM teachers WHERE name = ? LIMIT 1",
      [name]
    );
    const row = result.values?.[0];
    if (!row) return undefined;
    return {
      id: row.id,
      uuid: row.uuid,
      name: row.name,
      phone: row.phone,
      address: row.address,
      passwordHash: row.password_hash,
      passwordSalt: row.password_salt,
      passwordType: row.password_type || "numeric-4"
    };
  }

  async create(teacher) {
    await this.database.run(
      `INSERT INTO teachers
        (uuid, name, phone, address, password_hash, password_salt, password_type, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        teacher.uuid, teacher.name, teacher.phone, teacher.address,
        teacher.passwordHash, teacher.passwordSalt, teacher.passwordType || "numeric-4",
        teacher.createdAt
      ]
    );
  }

  async updatePassword(id, credentials) {
    await this.database.run(
      "UPDATE teachers SET password_hash = ?, password_salt = ?, password_type = ? WHERE id = ?",
      [credentials.passwordHash, credentials.passwordSalt, credentials.passwordType, id]
    );
    const result = await this.database.query("SELECT id FROM teachers WHERE id = ? LIMIT 1", [id]);
    if (!result.values?.length) {
      throw new Error("لم يتم العثور على حساب المستخدم لتحديث كلمة المرور.");
    }
  }
}
