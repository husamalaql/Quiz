import { showToast } from "./components/toast/toast.js";
import { AuthService } from "./domain/auth/auth-service.js";
import {
  protectCredentialsWithBiometrics,
  readBiometricCredentials
} from "./platform/biometric.js";

/* يدير الانتقال بين شاشة الدخول ولوحة التحكم ويربط الواجهة بخدمات المصادقة. */
export function startApplication(teacherRepository) {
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
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 11a2 2 0 0 0-2 2c0 2.5-.4 4.5-1.2 6"/>
            <path d="M14 13c0 3.2-.5 5.6-1.5 7.5M8 13c0 4-.7 6.5-2 8"/>
            <path d="M6 10a6 6 0 0 1 11.8 1.5M4 8a8.5 8.5 0 0 1 16.5 2.5"/>
            <path d="M18 15c-.1 2.1-.4 3.8-1 5.3"/>
          </svg>
          <span>الدخول عبر البصمة</span>
        </button>
      </section>
    `;

    const form = document.getElementById("login-form");
    const loginButton = document.getElementById("login-button");
    const biometricButton = document.getElementById("biometric-button");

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