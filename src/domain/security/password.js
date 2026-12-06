const ITERATIONS = 310000;
const KEY_LENGTH = 256;

/* يحول البيانات الثنائية إلى تمثيل سداسي لتخزينها بشكل موحد في قاعدتي البيانات. */
function toHex(buffer) {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/* ينشئ تجزئة PBKDF2 مع ملح مستقل لكل حساب بدلاً من حفظ كلمة المرور الأصلية. */
export async function createPasswordRecord(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: ITERATIONS, hash: "SHA-256" },
    key,
    KEY_LENGTH
  );

  return { passwordHash: toHex(bits), passwordSalt: toHex(salt) };
}

/* يقارن كلمة المرور المدخلة بالتجزئة المحفوظة دون كشف كلمة المرور الأصلية. */
export async function verifyPassword(password, passwordSalt, expectedHash) {
  const salt = Uint8Array.from(
    passwordSalt.match(/.{2}/g) ?? [],
    (part) => Number.parseInt(part, 16)
  );

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: ITERATIONS, hash: "SHA-256" },
    key,
    KEY_LENGTH
  );

  return toHex(bits) === expectedHash;
}