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
      CREATE TABLE IF NOT EXISTS education_details (
        id TEXT PRIMARY KEY NOT NULL CHECK (id = 'default'),
        name TEXT NULL,
        logo_data_url TEXT NULL,
        phone TEXT NULL,
        address TEXT NULL,
        email TEXT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    await this.database.execute(`
      CREATE TABLE IF NOT EXISTS teachers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uuid TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL UNIQUE,
        phone TEXT NULL,
        address TEXT NULL,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        password_type TEXT NOT NULL DEFAULT 'text',
        created_at TEXT NOT NULL
      );
    `);

    const columns = await this.database.query("PRAGMA table_info(teachers)");
    const hasPasswordType = (columns.values || []).some((column) => column.name === "password_type");
    if (!hasPasswordType) {
      await this.database.execute(
        "ALTER TABLE teachers ADD COLUMN password_type TEXT NOT NULL DEFAULT 'text'"
      );
    }
    await this.database.execute("CREATE INDEX IF NOT EXISTS idx_teachers_name ON teachers(name)");

    await this.database.execute(`
      CREATE TABLE IF NOT EXISTS templates (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        paper_size TEXT NOT NULL,
        margins_json TEXT NOT NULL,
        start_header_json TEXT NOT NULL DEFAULT '{}',
        questions_json TEXT NOT NULL DEFAULT '{}',
        end_header_json TEXT NOT NULL DEFAULT '{}',
        continuation_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL
      );
    `);
    const templateColumns = await this.database.query("PRAGMA table_info(templates)");
    const hasStartHeader = (templateColumns.values || []).some((column) => column.name === "start_header_json");
    if (!hasStartHeader) {
      await this.database.execute("ALTER TABLE templates ADD COLUMN start_header_json TEXT NOT NULL DEFAULT '{}'");
    }
    const sectionColumns = [
      ["questions_json", "questions_json TEXT NOT NULL DEFAULT '{}'"],
      ["end_header_json", "end_header_json TEXT NOT NULL DEFAULT '{}'"],
      ["continuation_json", "continuation_json TEXT NOT NULL DEFAULT '{}'"]
    ];
    for (const [columnName, definition] of sectionColumns) {
      if (!(templateColumns.values || []).some((column) => column.name === columnName)) {
        await this.database.execute("ALTER TABLE templates ADD COLUMN " + definition);
      }
    }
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
      passwordType: row.password_type || "text"
    };
  }

  /* يعيد الحسابات المسجلة للتحقق من كلمة المرور دون إدخال اسم المستخدم. */
  async findAll() {
    const result = await this.database.query(
      "SELECT id, uuid, name, phone, address, password_hash, password_salt, password_type FROM teachers ORDER BY id ASC"
    );
    return (result.values || []).map((row) => ({
      id: row.id,
      uuid: row.uuid,
      name: row.name,
      phone: row.phone,
      address: row.address,
      passwordHash: row.password_hash,
      passwordSalt: row.password_salt,
      passwordType: row.password_type || "text"
    }));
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

  /* يعيد بيانات جهة التعليم المخزنة أو قيمة فارغة عند عدم إعدادها. */
  async getEducationDetails() {
    const result = await this.database.query(
      "SELECT name, logo_data_url, phone, address, email FROM education_details WHERE id = 'default' LIMIT 1"
    );
    const row = result.values?.[0];
    return row ? {
      name: row.name || "",
      logoDataUrl: row.logo_data_url || "",
      phone: row.phone || "",
      address: row.address || "",
      email: row.email || ""
    } : null;
  }

  /* يحفظ بيانات جهة التعليم الاختيارية في سجل واحد مستقل عن حسابات المدرسين. */
  async saveEducationDetails(details) {
    await this.database.run(
      `INSERT INTO education_details (id, name, logo_data_url, phone, address, email, updated_at)
       VALUES ('default', ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         logo_data_url = excluded.logo_data_url,
         phone = excluded.phone,
         address = excluded.address,
         email = excluded.email,
         updated_at = excluded.updated_at`,
      [
        details.name || null,
        details.logoDataUrl || null,
        details.phone || null,
        details.address || null,
        details.email || null,
        new Date().toISOString()
      ]
    );
  }

  /* يعيد القوالب المحفوظة مرتبة من الأحدث إلى الأقدم. */
  async getTemplates() {
    const result = await this.database.query(
      "SELECT id, name, paper_size, margins_json, start_header_json, questions_json, end_header_json, continuation_json, updated_at FROM templates ORDER BY updated_at DESC"
    );
    return (result.values || []).map((row) => ({
      id: row.id,
      name: row.name,
      paperSize: row.paper_size,
      margins: JSON.parse(row.margins_json || "{}"),
      startHeader: JSON.parse(row.start_header_json || "{}"),
      questions: JSON.parse(row.questions_json || "{}"),
      endHeader: JSON.parse(row.end_header_json || "{}"),
      continuation: JSON.parse(row.continuation_json || "{}"),
      updatedAt: row.updated_at
    }));
  }

  /* يحفظ بيانات القالب أو يحدثها باستخدام معرف ثابت داخل قاعدة SQLite. */
  async saveTemplate(template) {
    await this.database.run(
      `INSERT INTO templates (id, name, paper_size, margins_json, start_header_json, questions_json, end_header_json, continuation_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         paper_size = excluded.paper_size,
         margins_json = excluded.margins_json,
         start_header_json = excluded.start_header_json,
         questions_json = excluded.questions_json,
         end_header_json = excluded.end_header_json,
         continuation_json = excluded.continuation_json,
         updated_at = excluded.updated_at`,
      [
        template.id,
        template.name,
        template.paperSize,
        JSON.stringify(template.margins || {}),
        JSON.stringify(template.startHeader || {}),
        JSON.stringify(template.questions || {}),
        JSON.stringify(template.endHeader || {}),
        JSON.stringify(template.continuation || {}),
        new Date().toISOString()
      ]
    );
  }

  /* يحذف قالب الاختبار المحدد دون التأثير على بقية القوالب. */
  async deleteTemplate(id) {
    await this.database.run("DELETE FROM templates WHERE id = ?", [id]);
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
