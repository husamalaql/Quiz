import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { showToast } from "./components/toast/toast.js";
import { showCustomDialog } from "./components/dialog/custom-dialog.js";
import packageInfo from "../package.json";
import { AuthService } from "./domain/auth/auth-service.js";
import { isBiometricAvailable, authenticateWithBiometrics } from "./platform/biometric.js";

const BIOMETRIC_USERNAME_KEY = "quiz.biometric.username";
const PASSWORD_TYPES = ["text", "numeric-4", "numeric-6"];

/* يدير تسجيل الدخول ولوحة التحكم والإعدادات ويربطها بخدمات المصادقة والتحديث. */
export function startApplication(teacherRepository, updateService) {
  const authService = new AuthService(teacherRepository);
  const app = document.getElementById("app");
  let currentTeacher = null;
  let pendingUpdate = false;
  let checkingUpdate = false;
  let settingsBackListener = null;
  let settingsBackListenerToken = 0;

  /* يزيل مستمع زر الرجوع عند مغادرة صفحة الإعدادات. */
  function clearPageBackListener() {
    settingsBackListenerToken += 1;
    const listener = settingsBackListener;
    settingsBackListener = null;
    if (listener) {
      listener.remove().catch((error) => {
        console.warn("Could not remove settings back listener:", error);
      });
    }
  }

  /* يغلق زر الرجوع النافذة المفتوحة أولاً، ثم يعيد صفحة الإعدادات إلى لوحة التحكم. */
  function attachPageBackListener(onBack) {
    clearPageBackListener();
    if (Capacitor.getPlatform() !== "android") return;
    const listenerToken = ++settingsBackListenerToken;
    App.addListener("backButton", () => {
      if (listenerToken !== settingsBackListenerToken) return;
      const activeDialog = document.querySelector("dialog[open]");
      if (activeDialog) {
        activeDialog.dispatchEvent(new Event("cancel", { cancelable: true }));
        return;
      }
      onBack();
    }).then((listener) => {
      if (listenerToken !== settingsBackListenerToken) {
        listener.remove().catch((error) => {
          console.warn("Could not remove stale settings back listener:", error);
        });
        return;
      }
      settingsBackListener = listener;
    }).catch((error) => {
      console.warn("Android back button listener is unavailable:", error);
    });
  }

  renderLogin();

  /* ينشئ حقل كلمة المرور النصي أو واجهة المؤشرات الرقمية. */
  function createPasswordControl(container, type, id, placeholder) {
    container.replaceChildren();
    const numeric = type === "numeric-4" || type === "numeric-6";
    const length = type === "numeric-6" ? 6 : 4;
    if (!numeric) {
      const input = document.createElement("input");
      input.className = "auth-field";
      input.id = id;
      input.type = "password";
      input.placeholder = placeholder;
      input.setAttribute("aria-label", placeholder);
      input.autocomplete = id === "password" ? "current-password" : "new-password";
      input.required = true;
      container.append(input);
      return {
        input, root: input, getValue: () => input.value, focus: () => input.focus(),
        setInvalid: () => input.setAttribute("aria-invalid", "true"),
        clearInvalid: () => input.removeAttribute("aria-invalid")
      };
    }

    const root = document.createElement("div");
    root.className = "pin-entry";
    const dots = document.createElement("div");
    dots.className = "pin-dots";
    dots.setAttribute("aria-hidden", "true");
    for (let i = 0; i < length; i += 1) {
      const dot = document.createElement("span");
      dot.className = "pin-dot";
      dots.append(dot);
    }
    const input = document.createElement("input");
    input.className = "pin-input";
    input.id = id;
    input.type = "text";
    input.inputMode = "numeric";
    input.pattern = "[0-9]*";
    input.maxLength = length;
    input.autocomplete = "off";
    input.setAttribute("aria-label", placeholder);
    input.required = true;
    const updateDots = () => [...dots.children].forEach((dot, i) =>
      dot.classList.toggle("is-filled", i < input.value.length));
    input.addEventListener("input", () => {
      input.value = input.value.replace(/[^0-9]/g, "").slice(0, length);
      updateDots();
    });
    input.addEventListener("focus", () => root.classList.add("is-focused"));
    input.addEventListener("blur", () => root.classList.remove("is-focused"));
    root.append(dots, input);
    container.append(root);
    return {
      input, root, getValue: () => input.value, focus: () => input.focus(),
      setInvalid: () => { input.setAttribute("aria-invalid", "true"); root.setAttribute("aria-invalid", "true"); },
      clearInvalid: () => { input.removeAttribute("aria-invalid"); root.removeAttribute("aria-invalid"); }
    };
  }

  /* يطبق اهتزاز الحقول والهاتف وألوان الخطأ المستخدمة في شاشة الدخول. */
  function showCredentialError(controls, button, message) {
    controls.forEach((control) => {
      control.setInvalid();
      control.root.classList.remove("login-error-shake");
      void control.root.offsetWidth;
      control.root.classList.add("login-error-shake");
    });
    if (button) {
      button.classList.remove("login-error-shake", "login-error-flash");
      void button.offsetWidth;
      button.classList.add("login-error-shake", "login-error-flash");
      window.setTimeout(() => button.classList.remove("login-error-flash", "login-error-shake"), 1000);
    }
    window.setTimeout(() => controls.forEach((control) =>
      control.root.classList.remove("login-error-shake")), 550);
    try {
      if (typeof navigator.vibrate === "function") navigator.vibrate([120, 70, 120]);
    } catch (error) {
      console.warn("Device vibration is unavailable:", error);
    }
    showToast(message, "error", { shake: true });
  }

  function renderLogin() {
    app.className = "auth-page";
    app.innerHTML = `
      <section class="auth-card" aria-label="تسجيل الدخول">
        <div class="auth-heading">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="m10 17 5-5-5-5"/><path d="M15 12H3"/>
          </svg><h1>تسجيل الدخول</h1>
        </div>
        <form id="login-form" class="auth-form" autocomplete="off">
          <div id="password-control"></div>
          <button class="auth-submit" id="login-button" type="submit">دخول</button>
        </form>
        <button class="auth-biometric" id="biometric-button" type="button">
          <!-- تعرض أيقونة البصمة نفسها المستخدمة في مشروع Stock. -->
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 11a2 2 0 0 0-2 2c0 2.2-.4 4.3-1.2 6.3M14 13c0 3.1-.6 5.7-1.7 8M8 13a4 4 0 0 1 8 0c0 1.2-.1 2.3-.3 3.3M5.5 13a6.5 6.5 0 0 1 13 0M3 13a9 9 0 0 1 18 0M5.2 17.2c.3 1.2.7 2.3 1.2 3.3"/>
          </svg><span>الدخول عبر البصمة</span>
        </button>
      </section>`;

    const form = document.getElementById("login-form");
    const passwordContainer = document.getElementById("password-control");
    const loginButton = document.getElementById("login-button");
    const biometricButton = document.getElementById("biometric-button");
    let passwordType = "text";
    let passwordControl = createPasswordControl(passwordContainer, passwordType, "password", "كلمة المرور");
    let errorActive = false;
    let loginReady = false;
    let loginInProgress = false;

    passwordControl.input.disabled = true;
    loginButton.disabled = true;
    loginButton.hidden = true;

    /* يحدد نوع كلمة المرور من الحسابات المسجلة ثم يجهز حقل الدخول المناسب. */
    authService.getPasswordType().then((type) => {
      passwordType = PASSWORD_TYPES.includes(type) ? type : "text";
      passwordControl = createPasswordControl(passwordContainer, passwordType, "password", "كلمة المرور");
      passwordControl.input.disabled = false;
      loginButton.hidden = passwordType !== "text";
      loginButton.disabled = false;
      loginReady = true;
    }).catch(() => {
      passwordType = "text";
      passwordControl = createPasswordControl(passwordContainer, passwordType, "password", "كلمة المرور");
      passwordControl.input.disabled = false;
      loginButton.hidden = false;
      loginButton.disabled = false;
      loginReady = true;
    });

    biometricButton.hidden = true;
    isBiometricAvailable().then((available) => {
      if (biometricButton.isConnected) biometricButton.hidden = !available;
    }).catch(() => {
      if (biometricButton.isConnected) biometricButton.hidden = true;
    });

    const clearError = () => {
      errorActive = false;
      passwordControl.clearInvalid();
      passwordControl.root.classList.remove("login-error-shake");
      loginButton.classList.remove("login-error-shake", "login-error-flash");
    };
    const showLoginError = () => {
      errorActive = true;
      showCredentialError(
        [passwordControl],
        loginButton.hidden ? null : loginButton,
        "كلمة المرور غير صحيحة."
      );
    };

    /* يتحقق من كلمة المرور ويفتح لوحة التحكم فور نجاح المصادقة. */
    const attemptLogin = async () => {
      if (!loginReady || loginInProgress) return;
      const password = passwordControl.getValue();
      const requiredLength = passwordType === "numeric-6" ? 6 : 4;
      if (!password || (passwordType !== "text" && password.length !== requiredLength)) {
        showLoginError();
        return;
      }

      loginInProgress = true;
      loginButton.disabled = true;
      passwordControl.input.disabled = true;
      try {
        const teacher = await authService.login(password);
        if (!teacher) {
          showLoginError();
          return;
        }
        currentTeacher = teacher;
        localStorage.setItem(BIOMETRIC_USERNAME_KEY, teacher.name);
        showToast("تم تسجيل الدخول بنجاح.", "success");
        renderDashboard();
      } catch {
        showToast("تعذر الاتصال بقاعدة البيانات.", "error");
      } finally {
        loginInProgress = false;
        if (loginButton.isConnected) {
          loginButton.disabled = false;
          passwordControl.input.disabled = false;
        }
      }
    };

    passwordContainer.addEventListener("beforeinput", (event) => {
      if (!errorActive || event.target !== passwordControl.input) return;
      clearError();
      passwordControl.input.value = "";
    });

    passwordContainer.addEventListener("input", () => {
      const requiredLength = passwordType === "numeric-6" ? 6 : 4;
      if (
        loginReady &&
        passwordType !== "text" &&
        passwordControl.getValue().length === requiredLength
      ) {
        attemptLogin();
      }
    });

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      attemptLogin();
    });

    biometricButton.addEventListener("click", async () => {
      biometricButton.disabled = true;
      try {
        const username = localStorage.getItem(BIOMETRIC_USERNAME_KEY);
        if (!username) throw new Error("سجل الدخول بكلمة المرور أولاً لاستخدام الدخول بالبصمة.");
        await authenticateWithBiometrics();
        const teacher = await authService.loginWithBiometrics(username);
        if (!teacher) {
          localStorage.removeItem(BIOMETRIC_USERNAME_KEY);
          showToast("تعذر العثور على الحساب المرتبط بالبصمة. استخدم كلمة المرور.", "error");
          return;
        }
        currentTeacher = teacher;
        showToast("تم تسجيل الدخول بنجاح.", "success");
        renderDashboard();
      } catch (error) {
        showToast("تعذر التحقق من البصمة. تحقق من إعدادات الجهاز وحاول مجدداً.", "warning");
      } finally {
        if (biometricButton.isConnected) biometricButton.disabled = false;
      }
    });
  }

  /* ينفذ فحص التحديث أو تطبيقه مع الحفاظ على حالته أثناء التنقل. */
  function attachUpdateAction(button) {
    const setState = (label, state) => {
      button.textContent = label;
      button.dataset.state = state;
    };
    button.addEventListener("click", async () => {
      if (checkingUpdate) return;
      checkingUpdate = true;
      button.disabled = true;
      try {
        if (!pendingUpdate) {
          setState("جارٍ التحقق من وجود تحديث", "checking");
          const result = await updateService.checkForUpdate();
          if (!result.available) {
            setState("هذا آخر تحديث", "current");
            return;
          }
          pendingUpdate = true;
          setState("يوجد تحديث جديد", "available");
          return;
        }
        setState("جارٍ تطبيق التحديث", "applying");
        await updateService.applyPendingUpdate();
      } catch (error) {
        pendingUpdate = false;
        setState("التحقق من التحديث", "checking");
        showToast("تعذر إكمال التحديث. حاول مرة أخرى.", "error");
      } finally {
        checkingUpdate = false;
        if (button.isConnected) button.disabled = false;
      }
    });
  }

  function renderDashboard() {
    clearPageBackListener();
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
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M15 21h4a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2h-4"/><path d="m8 7-5 5 5 5"/><path d="M3 12h12"/>
          </svg>
        </button>
      </header>`;
    document.getElementById("settings-button").addEventListener("click", renderSettings);
    document.getElementById("logout-button").addEventListener("click", () => {
      currentTeacher = null;
      renderLogin();
    });
  }

  /* تعرض صفحة الإعدادات وتضع زر التحديث بعد زر تعديل كلمة المرور. */
  async function renderSettings() {
    app.className = "settings-page";
    app.innerHTML = `
      <header class="settings-toolbar">
        <span aria-hidden="true"></span>
        <h1>الإعدادات</h1>
        <button class="dashboard-toolbar-button" id="settings-back" type="button" aria-label="العودة" title="العودة">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M15 6 9 12 15 18M9 12H21"/>
          </svg>
        </button>
      </header>
      <main class="settings-content">
        <button class="settings-action-button" id="manage-templates-button" type="button">إدارة القوالب</button>
        <button class="settings-action-button" id="education-details-button" type="button">بيانات جهة التعليم</button>
        <button class="settings-action-button" id="change-password-button" type="button">تعديل كلمة المرور</button>
        <section class="auth-update settings-update" aria-label="تحديث التطبيق">
          <button class="auth-update-button" id="update-button" data-state="checking" type="button">التحقق من التحديث</button>
          <p class="auth-version">الإصدار: ${packageInfo.version}</p>
        </section>
      </main>`;
    attachPageBackListener(renderDashboard);
    document.getElementById("settings-back").addEventListener("click", renderDashboard);
    document.getElementById("manage-templates-button").addEventListener("click", renderTemplateLibrary);
    document.getElementById("education-details-button").addEventListener("click", beginEducationDetails);
    document.getElementById("change-password-button").addEventListener("click", beginPasswordChange);
    const updateButton = document.getElementById("update-button");
    attachUpdateAction(updateButton);
    if (pendingUpdate) {
      updateButton.textContent = "يوجد تحديث جديد";
      updateButton.dataset.state = "available";
    }
    try {
      const version = await updateService.getCurrentVersion();
      const label = app.querySelector(".auth-version");
      if (label?.isConnected) label.textContent = "الإصدار: " + version;
    } catch {
      // يبقى رقم الإصدار المضمن في الحزمة عند تعذر قراءة معلومات Android.
    }
  }

  /* تعرض القوالب المحفوظة وتتيح إنشاء قالب أو فتحه للتحرير. */
  async function renderTemplateLibrary() {
    app.className = "templates-page";
    app.innerHTML = `
      <header class="settings-toolbar">
        <button class="dashboard-toolbar-button" id="template-add" type="button" aria-label="إضافة قالب" title="إضافة قالب">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
            <path d="M12 5v14M5 12h14"/>
          </svg>
        </button>
        <h1>قوالب الاختبارات</h1>
        <button class="dashboard-toolbar-button" id="templates-back" type="button" aria-label="العودة" title="العودة">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M15 6 9 12 15 18M9 12H21"/>
          </svg>
        </button>
      </header>
      <main class="templates-content" id="templates-list">
        <p class="templates-empty-state">جارٍ تحميل القوالب...</p>
      </main>`;
    attachPageBackListener(renderSettings);
    document.getElementById("templates-back").addEventListener("click", renderSettings);
    document.getElementById("template-add").addEventListener("click", () => renderTemplateEditor());

    try {
      const templates = await teacherRepository.getTemplates();
      const list = document.getElementById("templates-list");
      if (!list || app.className !== "templates-page") return;
      list.replaceChildren();
      if (!templates.length) {
        const empty = document.createElement("p");
        empty.className = "templates-empty-state";
        empty.textContent = "لا توجد قوالب حتى الآن.";
        list.append(empty);
        return;
      }
      templates.forEach((template) => {
        const card = document.createElement("button");
        card.type = "button";
        card.className = "template-card";
        const name = document.createElement("strong");
        name.className = "template-card-name";
        name.textContent = template.name;
        const details = document.createElement("span");
        details.className = "template-card-details";
        details.textContent = `حجم الورقة: ${template.paperSize}`;
        card.append(name, details);
        card.addEventListener("click", () => renderTemplateEditor(template));
        list.append(card);
      });
    } catch (error) {
      const list = document.getElementById("templates-list");
      if (list) list.textContent = "تعذر تحميل القوالب المحفوظة.";
      showToast("تعذر تحميل القوالب.", "error");
    }
  }

  /* ينشئ قالباً جديداً أو يفتح بيانات قالب محفوظ مع الحفاظ على إعداداته. */
  function renderTemplateEditor(savedTemplate = null) {
    const templateData = savedTemplate ? {
      ...savedTemplate,
      margins: { top: "10", bottom: "10", right: "10", left: "10", ...(savedTemplate.margins || {}) }
    } : {
      id: null,
      name: "",
      paperSize: "A4",
      margins: { top: "10", bottom: "10", right: "10", left: "10" }
    };
    app.className = "template-editor-page";
    app.innerHTML = `
      <header class="settings-toolbar">
        <button class="dashboard-toolbar-button" id="template-preview" type="button" aria-label="معاينة القالب" title="معاينة القالب">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M2.5 12s3.4-6 9.5-6 9.5 6 9.5 6-3.4 6-9.5 6-9.5-6-9.5-6Z"/>
            <circle cx="12" cy="12" r="2.7"/>
          </svg>
        </button>
        <h1>تحرير قالب</h1>
        <button class="dashboard-toolbar-button" id="template-editor-back" type="button" aria-label="العودة" title="العودة">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M15 6 9 12 15 18M9 12H21"/>
          </svg>
        </button>
      </header>
      <main class="template-editor-content" aria-label="أقسام تحرير القالب">
        <div class="template-editor-sections">
          <button class="settings-action-button" id="template-data-button" type="button">بيانات القالب</button>
          <button class="settings-action-button" data-template-section="start">تحرير ترويسة البداية</button>
          <button class="settings-action-button" data-template-section="question">تحرير مربع السؤال</button>
          <button class="settings-action-button" data-template-section="continuation">تحرير ترويسة التكملة</button>
          <button class="settings-action-button" data-template-section="grades">تحرير ترويسة الدرجات</button>
        </div>
      </main>`;
    attachPageBackListener(renderTemplateLibrary);
    document.getElementById("template-editor-back").addEventListener("click", renderTemplateLibrary);
    document.getElementById("template-data-button").addEventListener("click", openTemplateData);
    document.getElementById("template-preview").addEventListener("click", () => renderTemplatePreview(templateData, renderTemplateEditor));
    app.querySelectorAll("[data-template-section]").forEach((button) => {
      button.addEventListener("click", () => openTemplateSection(button.dataset.templateSection));
    });

    /* تعرض حقول اسم القالب ومقاس الورقة وهوامشها بوحدة المليمتر. */
    async function openTemplateData() {
      const body = document.createElement("div");
      body.className = "template-data-form";
      const name = createTemplateField(body, "اسم القالب", "text", templateData.name);
      const sizeLabel = document.createElement("label");
      sizeLabel.className = "template-field-label";
      sizeLabel.textContent = "حجم الورقة";
      const size = document.createElement("select");
      size.className = "template-field-control";
      [["A4", "A4"], ["A5", "A5"], ["A3", "A3"]].forEach(([value, label]) => {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = label;
        size.append(option);
      });
      size.value = templateData.paperSize;
      body.append(sizeLabel, size);
      const marginsTitle = document.createElement("p");
      marginsTitle.className = "template-field-label";
      marginsTitle.textContent = "الهوامش (ملم)";
      body.append(marginsTitle);
      const marginsGrid = document.createElement("div");
      marginsGrid.className = "template-margins-grid";
      body.append(marginsGrid);
      const margins = {};
      /* تنشئ حقول الهوامش بعناوين عائمة داخل حدود كل إطار. */
      [["top", "علوي"], ["bottom", "سفلي"], ["right", "أيمن"], ["left", "أيسر"]].forEach(([key, label]) => {
        const wrapper = document.createElement("div");
        wrapper.className = "template-margin-field";
        const input = document.createElement("input");
        input.className = "template-field-control";
        input.type = "number";
        input.inputMode = "decimal";
        input.placeholder = " ";
        input.value = templateData.margins[key] ?? "10";
        input.min = "0";
        input.step = "1";
        const fieldLabel = document.createElement("label");
        fieldLabel.textContent = label;
        wrapper.append(input, fieldLabel);
        marginsGrid.append(wrapper);
        margins[key] = input;
      });
      await showCustomDialog({
        title: "بيانات القالب",
        body,
        type: "info",
        actions: [
          {
            label: "حفظ", value: "save", type: "success",
            onClick: async () => {
              if (!name.value.trim()) {
                name.focus();
                showToast("أدخل اسم القالب.", "warning");
                return false;
              }
              if (Object.values(margins).some((input) => input.value === "" || !Number.isFinite(Number(input.value)) || Number(input.value) < 0)) {
                showToast("تحقق من قيم الهوامش.", "warning");
                return false;
              }
              templateData.name = name.value.trim();
              templateData.paperSize = size.value;
              Object.keys(margins).forEach((key) => {
                templateData.margins[key] = String(Number(margins[key].value));
              });
              if (!templateData.id) templateData.id = crypto.randomUUID();
              try {
                await teacherRepository.saveTemplate(templateData);
                showToast("تم حفظ القالب بنجاح.", "success");
                return true;
              } catch (error) {
                showToast("تعذر حفظ القالب في التخزين.", "error");
                return false;
              }
            }
          },
          { label: "إغلاق", value: "close" }
        ]
      });
    }

    /* تنشئ حقلاً بعنوان واضح وتعيد عنصر الإدخال لاستخدام قيمته لاحقاً. */
    function createTemplateField(container, labelText, type, value) {
      const wrapper = document.createElement("label");
      wrapper.className = "template-field";
      const label = document.createElement("span");
      label.className = "template-field-label";
      label.textContent = labelText;
      const input = document.createElement("input");
      input.className = "template-field-control";
      input.type = type;
      input.value = value || "";
      wrapper.append(label, input);
      container.append(wrapper);
      return input;
    }

    /* تفتح واجهة القسم المحدد كمساحة أولية دون افتراض أدوات تحريره التفصيلية. */
    function openTemplateSection(section) {
      const titles = {
        start: "ترويسة البداية",
        question: "مربع السؤال",
        continuation: "ترويسة التكملة",
        grades: "ترويسة الدرجات"
      };
      showCustomDialog({
        title: titles[section] || "تحرير القالب",
        message: "مساحة إعداد هذا القسم ستُجهز في المرحلة التالية.",
        type: "info",
        actions: [{ label: "إغلاق", value: "close" }]
      });
    }
  }

  /* تعرض ورقة فارغة بالمقاس والهوامش المسجلة للقالب المحدد. */
  function renderTemplatePreview(template, onBack) {
    const paperSizes = {
      A3: { width: 297, height: 420, maxWidth: 1123 },
      A4: { width: 210, height: 297, maxWidth: 794 },
      A5: { width: 148, height: 210, maxWidth: 560 }
    };
    const paper = paperSizes[template.paperSize] || paperSizes.A4;
    const margins = template.margins || {};
    const topPadding = (Number(margins.top ?? 10) / paper.width) * 100;
    const rightPadding = (Number(margins.right ?? 10) / paper.width) * 100;
    const bottomPadding = (Number(margins.bottom ?? 10) / paper.width) * 100;
    const leftPadding = (Number(margins.left ?? 10) / paper.width) * 100;

    app.className = "template-preview-page";
    app.innerHTML = `
      <header class="settings-toolbar">
        <span aria-hidden="true"></span>
        <h1>معاينة الورقة</h1>
        <button class="dashboard-toolbar-button" id="template-preview-back" type="button" aria-label="العودة" title="العودة">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M15 6 9 12 15 18M9 12H21"/>
          </svg>
        </button>
      </header>
      <main class="template-preview-content">
        <div class="template-preview-sheet-frame" id="template-preview-sheet-frame">
          <div class="template-preview-sheet" id="template-preview-sheet" aria-label="ورقة اختبار فارغة">
            <div class="template-preview-content-area" aria-hidden="true"></div>
          </div>
        </div>
      </main>`;
    const frame = document.getElementById("template-preview-sheet-frame");
    const sheet = document.getElementById("template-preview-sheet");
    frame.style.maxWidth = `${paper.maxWidth}px`;
    sheet.style.aspectRatio = `${paper.width} / ${paper.height}`;
    sheet.style.padding = `${topPadding}% ${rightPadding}% ${bottomPadding}% ${leftPadding}%`;
    attachPageBackListener(onBack);
    document.getElementById("template-preview-back").addEventListener("click", onBack);
  }

  /* يعرض بيانات جهة التعليم ويحفظها في قاعدة البيانات المحلية مع معاينة الشعار. */
  async function beginEducationDetails() {
    let details;
    try {
      details = await teacherRepository.getEducationDetails();
    } catch (error) {
      showToast("تعذر تحميل بيانات جهة التعليم.", "error");
      return;
    }

    const body = document.createElement("div");
    body.className = "education-form";
    const logoPicker = document.createElement("button");
    logoPicker.className = "education-logo-picker";
    logoPicker.type = "button";
    logoPicker.setAttribute("aria-label", "اختيار شعار جهة التعليم");

    const logoImage = document.createElement("img");
    logoImage.className = "education-logo-image";
    logoImage.alt = "شعار جهة التعليم";
    logoImage.hidden = true;

    const logoPlaceholder = document.createElement("span");
    logoPlaceholder.className = "education-logo-placeholder";
    logoPlaceholder.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg><span>إضافة الشعار</span>';

    const logoInput = document.createElement("input");
    logoInput.type = "file";
    logoInput.accept = "image/*";
    logoInput.hidden = true;
    let logoDataUrl = details?.logoDataUrl || "";

    const showLogo = (source) => {
      if (source) {
        logoImage.src = source;
        logoImage.hidden = false;
        logoPlaceholder.hidden = true;
      } else {
        logoImage.removeAttribute("src");
        logoImage.hidden = true;
        logoPlaceholder.hidden = false;
      }
    };
    showLogo(logoDataUrl);
    logoPicker.append(logoImage, logoPlaceholder);
    logoPicker.addEventListener("click", () => logoInput.click());
    logoInput.addEventListener("change", () => {
      const file = logoInput.files?.[0];
      if (!file) return;
      if (!file.type.startsWith("image/")) {
        showToast("اختر ملف صورة صالحاً.", "warning");
        logoInput.value = "";
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        logoDataUrl = String(reader.result || "");
        showLogo(logoDataUrl);
      };
      reader.onerror = () => showToast("تعذر قراءة الصورة المحددة.", "error");
      reader.readAsDataURL(file);
    });
    body.append(logoPicker, logoInput);

    const fields = [
      { key: "name", placeholder: "أدخل جهة التعليم", type: "text", value: details?.name },
      { key: "phone", placeholder: "أدخل رقم الهاتف", type: "tel", value: details?.phone },
      { key: "address", placeholder: "أدخل العنوان", type: "text", value: details?.address },
      { key: "email", placeholder: "أدخل البريد الإلكتروني", type: "email", value: details?.email }
    ];
    const inputs = {};
    for (const field of fields) {
      const wrapper = document.createElement("div");
      wrapper.className = "education-field";
      const input = document.createElement("input");
      input.id = "education-" + field.key;
      input.name = field.key;
      input.type = field.type;
      input.placeholder = " ";
      input.autocomplete = field.key === "email" ? "email" : field.key === "phone" ? "tel" : "off";
      input.value = field.value || "";
      input.setAttribute("aria-label", field.placeholder);
      const label = document.createElement("label");
      label.htmlFor = input.id;
      label.textContent = field.placeholder;
      wrapper.append(input, label);
      body.append(wrapper);
      inputs[field.key] = input;
    }

    await showCustomDialog({
      title: "بيانات جهة التعليم",
      body,
      type: "info",
      actions: [
        {
          label: "حفظ",
          value: "save",
          type: "success",
          onClick: async () => {
            const email = inputs.email.value.trim();
            if (email && !inputs.email.validity.valid) {
              inputs.email.focus();
              showToast("أدخل بريداً إلكترونياً صالحاً.", "warning");
              return false;
            }
            const nextDetails = {
              name: inputs.name.value.trim(),
              logoDataUrl,
              phone: inputs.phone.value.trim(),
              address: inputs.address.value.trim(),
              email
            };
            try {
              await teacherRepository.saveEducationDetails(nextDetails);
              showToast("تم حفظ بيانات جهة التعليم.", "success");
              return true;
            } catch (error) {
              showToast("تعذر حفظ بيانات جهة التعليم.", "error");
              return false;
            }
          }
        },
        { label: "إلغاء", value: "cancel" }
      ]
    });
  }

  /* يطلب نوع كلمة المرور ثم يعرض حقلي الإنشاء والتأكيد بالنمط المختار. */
  async function beginPasswordChange() {
    const choiceBody = document.createElement("div");
    choiceBody.className = "password-type-options";
    let selectedType = currentTeacher?.passwordType || "text";
    [["text", "كلمة مرور نصية"], ["numeric-4", "4 أرقام"], ["numeric-6", "6 أرقام"]].forEach(([value, label]) => {
      const item = document.createElement("label");
      item.className = "password-type-option";
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "password-type";
      radio.value = value;
      radio.checked = value === selectedType;
      radio.addEventListener("change", () => { selectedType = value; });
      const text = document.createElement("span");
      text.textContent = label;
      item.append(radio, text);
      choiceBody.append(item);
    });
    const choice = await showCustomDialog({
      title: "نوع كلمة المرور",
      message: "اختر نوع كلمة المرور الذي سيُستخدم في تسجيل الدخول.",
      body: choiceBody,
      type: "info",
      actions: [
        { label: "متابعة", value: "continue", onClick: () => !!selectedType },
        { label: "إلغاء", value: "cancel" }
      ]
    });
    if (choice !== "continue") return;

    const body = document.createElement("div");
    body.className = "password-change-form";
    const firstLabel = document.createElement("label");
    firstLabel.className = "password-field-label";
    firstLabel.textContent = "كلمة المرور الجديدة";
    const firstContainer = document.createElement("div");
    const secondLabel = document.createElement("label");
    secondLabel.className = "password-field-label";
    secondLabel.textContent = "إعادة كلمة المرور الجديدة";
    const secondContainer = document.createElement("div");
    body.append(firstLabel, firstContainer, secondLabel, secondContainer);

    const first = createPasswordControl(firstContainer, selectedType, "new-password", "كلمة المرور الجديدة");
    const second = createPasswordControl(secondContainer, selectedType, "confirm-password", "إعادة كلمة المرور الجديدة");
    if (selectedType !== "text") {
      const requiredLength = selectedType === "numeric-6" ? 6 : 4;
      first.input.addEventListener("input", () => {
        if (first.getValue().length === requiredLength) second.focus();
      });
    }

    await showCustomDialog({
      title: "تعديل كلمة المرور",
      message: "أدخل كلمة المرور الجديدة ثم أعد إدخالها للتأكيد.",
      body,
      type: "info",
      actions: [
        {
          label: "حفظ", value: "save", type: "success",
          onClick: async () => {
            const password = first.getValue();
            const confirmation = second.getValue();
            const requiredLength = selectedType === "numeric-6" ? 6 : 4;
            const incomplete = !password || !confirmation ||
              (selectedType !== "text" && (password.length !== requiredLength || confirmation.length !== requiredLength));
            if (incomplete) {
              showCredentialError([first, second], null, "أكمل حقلي كلمة المرور أولاً.");
              return false;
            }
            if (password !== confirmation) {
              showCredentialError([first, second], null, "كلمتا المرور غير متطابقتين.");
              return false;
            }
            try {
              await authService.changePassword(currentTeacher.id, password, selectedType);
              currentTeacher.passwordType = selectedType;
              showToast("تم تغيير كلمة المرور بنجاح.", "success");
              return true;
            } catch (error) {
              showToast("تعذر حفظ كلمة المرور.", "error");
              return false;
            }
          }
        },
        { label: "إلغاء", value: "cancel" }
      ]
    });
  }
}
