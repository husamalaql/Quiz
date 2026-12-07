import { showToast } from "./components/toast/toast.js";
import packageInfo from "../package.json";
import { AuthService } from "./domain/auth/auth-service.js";
import {
  protectCredentialsWithBiometrics,
  readBiometricCredentials
} from "./platform/biometric.js";

/* يدير الانتقال بين شاشة الدخول ولوحة التحكم ويربط الواجهة بخدمات المصادقة. */
export function startApplication(teacherRepository, updateService) {
  const authService = new AuthService(teacherRepository);
  const app = document.getElementById("app");

  renderLogin();

  function renderLogin() {
    app.className = "auth-page";
    app.innerHTML = `
      <section class="auth-card" aria-label="تسجيل الدخول">
        <div class="auth-heading">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/>
            <path d="m10 17 5-5-5-5"/>
            <path d="M15 12H3"/>
          </svg>
          <h1>تسجيل الدخول</h1>
        </div>
        <form id="login-form" class="auth-form" autocomplete="on">
          <input
            class="auth-field"
            id="username"
            name="username"
            type="text"
            placeholder="اسم المدرس"
            aria-label="اسم المدرس"
            autocomplete="username"
            required
          />
          <input
            class="auth-field"
            id="password"
            name="password"
            type="password"
            placeholder="كلمة المرور"
            aria-label="كلمة المرور"
            autocomplete="current-password"
            required
          />
          <button class="auth-submit" id="login-button" type="submit">دخول</button>
        </form>
        <button class="auth-biometric" id="biometric-button" type="button">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 11a2 2 0 0 0-2 2c0 1.7-.3 3.4-.8 5"/>
            <path d="M14 13c0 1.6-.2 3.2-.6 4.7"/>
            <path d="M8.5 15a6 6 0 0 0 1.5 4"/>
            <path d="M16 13a4 4 0 0 0-8 0"/>
            <path d="M6 13a6 6 0 0 1 12 0c0 2.1-.3 4.2-1 6.2"/>
            <path d="M4 13a8 8 0 0 1 16 0c0 2.8-.4 5.5-1.2 8"/>
            <path d="M12 3a10 10 0 0 1 10 10"/>
            <path d="M2 13A10 10 0 0 1 12 3"/>
          </svg>
          <span>الدخول عبر البصمة</span>
        </button>
        <section class="auth-update" aria-label="تحديث التطبيق">
          <p class="auth-version">الإصدار الحالي: ${packageInfo.version}</p>
          <p class="auth-update-status" id="update-status" role="status" aria-live="polite"></p>
          <button class="auth-update-button" id="update-button" type="button">التحقق من التحديث</button>
        </section>
      </section>
    `;

    const form = document.getElementById("login-form");
    const loginButton = document.getElementById("login-button");
    const biometricButton = document.getElementById("biometric-button");
    const updateButton = document.getElementById("update-button");
    const updateStatus = document.getElementById("update-status");
    let pendingUpdate = false;
    let checkingUpdate = false;

    updateButton.addEventListener("click", async () => {
      if (checkingUpdate) return;
      checkingUpdate = true;
      updateButton.disabled = true;
      try {
        if (!pendingUpdate) {
          updateStatus.textContent = "جارٍ التحقق من وجود تحديث...";
          const result = await updateService.checkForUpdate();
          if (!result.available) {
            updateStatus.textContent = "أنت تستخدم آخر نسخة";
            return;
          }
          pendingUpdate = true;
          updateButton.textContent = "تطبيق التحديث";
          updateStatus.textContent = result.type === "apk"
            ? "يوجد تحديث جديد يتطلب تحديث APK"
            : "يوجد تحديث جديد";
          return;
        }

        updateStatus.textContent = "جارٍ بدء تطبيق التحديث...";
        await updateService.applyPendingUpdate();
      } catch (error) {
        updateStatus.textContent = error.message || "تعذر التحقق من التحديث.";
        showToast(updateStatus.textContent, "error");
      } finally {
        checkingUpdate = false;
        if (updateButton.isConnected) updateButton.disabled = false;
      }
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const username = document.getElementById("username").value;
      const password = document.getElementById("password").value;

      loginButton.disabled = true;
      try {
        const teacher = await authService.login(username, password);
        if (!teacher) {
          showToast("اسم المدرس أو كلمة المرور غير صحيحة.", "error");
          return;
        }

        showToast("تم تسجيل الدخول بنجاح.", "success");
        renderDashboard();

        try {
          const saved = await protectCredentialsWithBiometrics(username.trim(), password);
          if (!saved) {
            showToast("يمكن استخدام كلمة المرور. البصمة غير متاحة على هذا الجهاز.", "info");
          }
        } catch {
          showToast("تم الدخول، لكن تعذر تفعيل الدخول بالبصمة.", "warning");
        }
      } catch {
        showToast("تعذر الاتصال بقاعدة البيانات.", "error");
      } finally {
        if (loginButton.isConnected) loginButton.disabled = false;
      }
    });

    biometricButton.addEventListener("click", async () => {
      biometricButton.disabled = true;
      try {
        const credentials = await readBiometricCredentials();
        const teacher = await authService.login(credentials.username, credentials.password);

        if (!teacher) {
          showToast("بيانات الدخول المحفوظة لم تعد صالحة. استخدم كلمة المرور.", "error");
          return;
        }

        showToast("تم تسجيل الدخول بنجاح.", "success");
        renderDashboard();
      } catch (error) {
        showToast(error.message || "تعذر التحقق من البصمة.", "warning");
      } finally {
        if (biometricButton.isConnected) biometricButton.disabled = false;
      }
    });
  }

  function renderDashboard() {
    app.className = "dashboard-page";
    app.replaceChildren();
  }
}
