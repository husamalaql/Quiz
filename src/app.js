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
            placeholder="اسم المستخدم"
            aria-label="اسم المستخدم"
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
          <!-- أيقونة البصمة من Iconoir، مرخصة برخصة MIT: https://iconoir.com/icons/fingerprint -->
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M7 3.516A9.004 9.004 0 0 1 20.648 8.5M21 22v-8M3 22V11c0-1.052.18-2.062.512-3"/>
            <path d="M18 22V11.3C18 7.82 15.314 5 12 5s-6 2.82-6 6.3V14m0 8v-4"/>
            <path d="M9 22V11.15C9 9.41 10.343 8 12 8c.865 0 1.645.385 2.193 1M15 22v-8m-3 8v-3.5m0-7.5v3"/>
          </svg>
          <span>الدخول عبر البصمة</span>
        </button>
      </section>
      <section class="auth-update" aria-label="تحديث التطبيق">
        <button class="auth-update-button" id="update-button" type="button">التحقق من التحديث</button>
        <p class="auth-update-status" id="update-status" role="status" aria-live="polite"></p>
        <p class="auth-version">الإصدار الحالي: ${packageInfo.version}</p>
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
          showToast("اسم المستخدم أو كلمة المرور غير صحيحة.", "error");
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
