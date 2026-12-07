import { showToast } from "./components/toast/toast.js";
import packageInfo from "../package.json";
import { AuthService } from "./domain/auth/auth-service.js";
import {
  isBiometricAvailable,
  authenticateWithBiometrics
} from "./platform/biometric.js";

const BIOMETRIC_USERNAME_KEY = "quiz.biometric.username";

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
        <button class="auth-update-button" id="update-button" data-state="checking" type="button">البحث عن تحديث</button>
        <p class="auth-version">الإصدار: ${packageInfo.version}</p>
      </section>
    `;

    const form = document.getElementById("login-form");
    const usernameInput = document.getElementById("username");
    const passwordInput = document.getElementById("password");
    const loginButton = document.getElementById("login-button");
    const biometricButton = document.getElementById("biometric-button");
    const updateButton = document.getElementById("update-button");
    biometricButton.hidden = true;
    isBiometricAvailable()
      .then((available) => {
        if (biometricButton.isConnected) biometricButton.hidden = !available;
      })
      .catch(() => {
        if (biometricButton.isConnected) biometricButton.hidden = true;
      });
    let loginErrorActive = false;
    let pendingUpdate = false;
    let checkingUpdate = false;

    // يمسح حالة الخطأ عند بدء إدخال بيانات جديدة.
    const clearLoginError = () => {
      loginErrorActive = false;
      usernameInput.removeAttribute("aria-invalid");
      passwordInput.removeAttribute("aria-invalid");
      usernameInput.classList.remove("login-error-shake");
      passwordInput.classList.remove("login-error-shake");
      loginButton.classList.remove("login-error-shake", "login-error-flash");
    };

    // يهز الهاتف وحقول الدخول والزر عند رفض بيانات المصادقة.
    const showLoginError = () => {
      loginErrorActive = true;
      usernameInput.setAttribute("aria-invalid", "true");
      passwordInput.setAttribute("aria-invalid", "true");

      [usernameInput, passwordInput, loginButton].forEach((element) => {
        element.classList.remove("login-error-shake");
        void element.offsetWidth;
        element.classList.add("login-error-shake");
      });

      loginButton.classList.add("login-error-flash");
      window.setTimeout(() => {
        loginButton.classList.remove("login-error-flash");
      }, 1000);
      window.setTimeout(() => {
        usernameInput.classList.remove("login-error-shake");
        passwordInput.classList.remove("login-error-shake");
        loginButton.classList.remove("login-error-shake");
      }, 550);

      try {
        if (typeof navigator.vibrate === "function") {
          navigator.vibrate([120, 70, 120]);
        }
      } catch (error) {
        console.warn("Device vibration is unavailable:", error);
      }

      showToast("اسم المستخدم أو كلمة المرور غير صحيحة.", "error", { shake: true });
    };

    // يعيد تهيئة حقلي الدخول بالكامل عند محاولة تصحيح بيانات غير صحيحة.
    [usernameInput, passwordInput].forEach((input) => {
      input.addEventListener("focus", () => {
        if (!loginErrorActive) return;
        usernameInput.value = "";
        passwordInput.value = "";
        clearLoginError();
      });
      input.addEventListener("input", () => {
        if (loginErrorActive) clearLoginError();
      });
    });

    // يحدّث نص زر التحديث وحالته لتتغير ألوان إطاره وفق النتيجة الحالية.
    const setUpdateState = (label, state) => {
      updateButton.textContent = label;
      updateButton.dataset.state = state;
    };

    updateButton.addEventListener("click", async () => {
      if (checkingUpdate) return;
      checkingUpdate = true;
      updateButton.disabled = true;
      try {
        if (!pendingUpdate) {
          setUpdateState("البحث عن تحديث", "checking");
          const result = await updateService.checkForUpdate();
          if (!result.available) {
            setUpdateState("هذا آخر تحديث", "current");
            return;
          }
          pendingUpdate = true;
          setUpdateState("هناك تحديث جديد", "available");
          return;
        }

        setUpdateState("تطبيق التحديث", "applying");
        updateButton.disabled = true;
        await updateService.applyPendingUpdate();
      } catch {
        pendingUpdate = false;
        setUpdateState("البحث عن تحديث", "checking");
        showToast("تعذر إكمال التحديث.", "error");
      } finally {
        checkingUpdate = false;
        if (updateButton.isConnected) updateButton.disabled = false;
      }
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const username = usernameInput.value;
      const password = passwordInput.value;

      loginButton.disabled = true;
      try {
        const teacher = await authService.login(username, password);
        if (!teacher) {
          showLoginError();
          return;
        }

        localStorage.setItem(BIOMETRIC_USERNAME_KEY, username.trim());
        showToast("تم تسجيل الدخول بنجاح.", "success");
        renderDashboard();
      } catch {
        showToast("تعذر الاتصال بقاعدة البيانات.", "error");
      } finally {
        if (loginButton.isConnected) loginButton.disabled = false;
      }
    });

    biometricButton.addEventListener("click", async () => {
      biometricButton.disabled = true;
      try {
        const username = localStorage.getItem(BIOMETRIC_USERNAME_KEY);
        if (!username) {
          throw new Error("سجل الدخول بكلمة المرور أولاً لاستخدام الدخول بالبصمة.");
        }

        await authenticateWithBiometrics();
        const teacher = await authService.loginWithBiometrics(username);

        if (!teacher) {
          localStorage.removeItem(BIOMETRIC_USERNAME_KEY);
          showToast("تعذر العثور على الحساب المرتبط بالبصمة. استخدم كلمة المرور.", "error");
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
    app.innerHTML = `
      <header class="dashboard-toolbar" aria-label="شريط الأدوات الرئيسي">
        <button class="dashboard-toolbar-button" id="settings-button" type="button" aria-label="الإعدادات" title="الإعدادات">
          <!-- أيقونة Settings من Material Icons، مرخصة برخصة Apache 2.0. -->
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M19.14 12.94c.04-.3.06-.61.06-.94s-.02-.64-.07-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.61-.22l-2.39.96a7.28 7.28 0 0 0-1.63-.94l-.36-2.54A.49.49 0 0 0 13.87 2h-3.84a.49.49 0 0 0-.49.42L9.18 4.96c-.59.23-1.13.55-1.63.94l-2.39-.96a.5.5 0 0 0-.61.22L2.63 8.48a.5.5 0 0 0 .12.64l2.03 1.58c-.05.3-.08.62-.08.94s.03.64.08.94l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32a.5.5 0 0 0 .61.22l2.39-.96c.5.39 1.04.71 1.63.94l.36 2.54a.49.49 0 0 0 .49.42h3.84a.49.49 0 0 0 .49-.42l.36-2.54c.59-.23 1.13-.55 1.63-.94l2.39.96a.5.5 0 0 0 .61-.22l1.92-3.32a.5.5 0 0 0-.12-.64zM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z"/>
          </svg>
        </button>
        <button class="dashboard-toolbar-button dashboard-logout-button" id="logout-button" type="button" aria-label="تسجيل الخروج" title="تسجيل الخروج">
          <!-- أيقونة Log Out من Lucide، مرخصة برخصة ISC. -->
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
            <path d="m16 17 5-5-5-5"/>
            <path d="M21 12H9"/>
          </svg>
        </button>
      </header>
    `;

    document.getElementById("settings-button").addEventListener("click", () => {
      showToast("قسم الإعدادات غير متاح حالياً.", "info");
    });

    document.getElementById("logout-button").addEventListener("click", () => {
      renderLogin();
    });
  }
}
