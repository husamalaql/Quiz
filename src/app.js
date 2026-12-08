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
    /* يجهز بنية ترويسة البداية مع الحفاظ على إعدادات القالب المحفوظة. */
    function createStartHeaderCell() {
      return { type: "text", text: "", imageDataUrl: "", border: { enabled: true, color: "#9aa8ba" } };
    }

    function createDefaultStartHeader() {
      return {
        columnCount: 1,
        columns: [{ rows: [createStartHeaderCell()] }],
        typography: { fontSize: 14, fontWeight: "400", lineHeight: 1.4 },
        textMargins: { top: 6, right: 6, bottom: 6, left: 6 }
      };
    }

    function normalizeStartHeader(source) {
      const defaults = createDefaultStartHeader();
      const value = source && typeof source === "object" ? source : {};
      const count = Math.max(1, Math.min(8, Number(value.columnCount) || defaults.columnCount));
      const columns = Array.from({ length: count }, (_, columnIndex) => {
        const savedColumn = value.columns?.[columnIndex];
        const savedRows = Array.isArray(savedColumn?.rows) ? savedColumn.rows : [];
        const rowCount = Math.max(1, Math.min(8, savedRows.length || 1));
        return {
          rows: Array.from({ length: rowCount }, (_, rowIndex) => {
            const savedCell = savedRows[rowIndex] || {};
            return {
              type: savedCell.type === "image" && savedCell.imageDataUrl ? "image" : "text",
              text: String(savedCell.text || ""),
              imageDataUrl: String(savedCell.imageDataUrl || ""),
              border: {
                enabled: savedCell.border?.enabled !== false,
                color: /^#[0-9a-f]{6}$/i.test(savedCell.border?.color || "") ? savedCell.border.color : "#9aa8ba"
              },
              typography: {
                fontSize: Math.max(6, Math.min(96, Number(savedCell.typography?.fontSize) || Number(value.typography?.fontSize) || 14)),
                fontWeight: ["400", "500", "600", "700", "800"].includes(String(savedCell.typography?.fontWeight || value.typography?.fontWeight))
                  ? String(savedCell.typography?.fontWeight || value.typography?.fontWeight) : "400",
                lineHeight: Math.max(0.8, Math.min(3, Number(savedCell.typography?.lineHeight) || Number(value.typography?.lineHeight) || 1.4))
              },
              textMargins: Object.fromEntries(["top", "right", "bottom", "left"].map((side) => [
                side, savedCell.textMargins?.[side] === undefined
                  ? (value.textMargins?.[side] === undefined ? defaults.textMargins[side] : Math.max(0, Math.min(100, Number(value.textMargins[side]) || 0)))
                  : Math.max(0, Math.min(100, Number(savedCell.textMargins[side]) || 0))
              ])),
              textStyle: {
                fontFamily: ["Arial", "Tahoma", "Amiri", "Cairo", "Traditional Arabic", "Times New Roman"].includes(savedCell.textStyle?.fontFamily) ? savedCell.textStyle.fontFamily : "Arial",
                color: /^#[0-9a-f]{6}$/i.test(savedCell.textStyle?.color || "") ? savedCell.textStyle.color : "#202b3c",
                backgroundColor: /^#[0-9a-f]{6}$/i.test(savedCell.textStyle?.backgroundColor || "") ? savedCell.textStyle.backgroundColor : "#ffffff",
                textBackground: /^#[0-9a-f]{6}$/i.test(savedCell.textStyle?.textBackground || "") ? savedCell.textStyle.textBackground : "#ffffff",
                bold: Boolean(savedCell.textStyle?.bold || Number(savedCell.typography?.fontWeight) >= 600),
                italic: Boolean(savedCell.textStyle?.italic), underline: Boolean(savedCell.textStyle?.underline),
                lineThrough: Boolean(savedCell.textStyle?.lineThrough),
                textAlign: ["right", "center", "left", "justify"].includes(savedCell.textStyle?.textAlign) ? savedCell.textStyle.textAlign : "right",
                direction: savedCell.textStyle?.direction === "ltr" ? "ltr" : "rtl",
                textIndent: Math.max(0, Math.min(120, Number(savedCell.textStyle?.textIndent) || 0))
              },
              border: {
                enabled: savedCell.border?.enabled !== false,
                color: /^#[0-9a-f]{6}$/i.test(savedCell.border?.color || "") ? savedCell.border.color : "#9aa8ba",
                width: [1, 2, 3, 4].includes(Number(savedCell.border?.width)) ? Number(savedCell.border.width) : 1,
                style: ["solid", "dashed", "dotted", "double"].includes(savedCell.border?.style) ? savedCell.border.style : "solid"
              },
              layout: {
                minHeightMm: Math.max(0, Math.min(300, Number(savedCell.layout?.minHeightMm) || 0)),
                verticalAlign: ["flex-start", "center", "flex-end"].includes(savedCell.layout?.verticalAlign) ? savedCell.layout.verticalAlign : "flex-start"
              }
            };
          })
        };
      });
      return {
        columnCount: count,
        columns,
        typography: {
          fontSize: Math.max(6, Math.min(96, Number(value.typography?.fontSize) || 14)),
          fontWeight: ["400", "500", "600", "700", "800"].includes(String(value.typography?.fontWeight))
            ? String(value.typography.fontWeight) : "400",
          lineHeight: Math.max(0.8, Math.min(3, Number(value.typography?.lineHeight) || 1.4))
        },
        textMargins: Object.fromEntries(["top", "right", "bottom", "left"].map((side) => [
          side, value.textMargins?.[side] === undefined
            ? defaults.textMargins[side]
            : Math.max(0, Math.min(100, Number(value.textMargins[side]) || 0))
        ]))
      };
    }

    const templateData = savedTemplate ? {
      ...savedTemplate,
      margins: { top: "10", bottom: "10", right: "10", left: "10", ...(savedTemplate.margins || {}) },
      startHeader: normalizeStartHeader(savedTemplate.startHeader)
    } : {
      id: null,
      name: "",
      paperSize: "A4",
      margins: { top: "10", bottom: "10", right: "10", left: "10" },
      startHeader: createDefaultStartHeader()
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

    /* تعرض صفحة إعداد ترويسة البداية وتدير أعمدتها وصفوفها ومحتوى خلاياها. */
    function renderStartHeaderEditor() {
      const headerData = normalizeStartHeader(templateData.startHeader);
      templateData.startHeader = headerData;
      let selectedCell = { column: 0, row: 0 };
      const paperWidthMm = ({ A3: 297, A4: 210, A5: 148 })[templateData.paperSize] || 210;
      app.className = "template-start-header-page";
      app.innerHTML = `
        <header class="settings-toolbar start-header-topbar">
          <button class="dashboard-toolbar-button" id="start-header-save" type="button" aria-label="حفظ الترويسة" title="حفظ الترويسة">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3h12l4 4v14H3V3h2Z"/><path d="M7 3v6h10V3M7 21v-8h10v8"/></svg>
          </button>
          <h1>تحرير ترويسة البداية</h1>
          <button class="dashboard-toolbar-button" id="start-header-back" type="button" aria-label="العودة" title="العودة">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6 9 12 15 18M9 12H21"/></svg>
          </button>
        </header>
        <nav class="start-header-ribbon" aria-label="شريط أدوات تحرير الترويسة">
          <div class="start-header-tabs" role="tablist" aria-label="تبويبات الأدوات">
            <button type="button" class="start-header-tab is-active" data-ribbon-tab="home" role="tab" aria-selected="true">الصفحة الرئيسية</button>
            <button type="button" class="start-header-tab" data-ribbon-tab="insert" role="tab" aria-selected="false">إدراج</button>
            <button type="button" class="start-header-tab" data-ribbon-tab="layout" role="tab" aria-selected="false">تخطيط</button>
            <button type="button" class="start-header-tab" data-ribbon-tab="design" role="tab" aria-selected="false">تصميم الجدول</button>
          </div>
          <div class="start-header-tab-panel" data-ribbon-panel="home">
            <section class="start-header-ribbon-group start-header-clipboard-group">
              <div class="start-header-ribbon-controls">
                <button class="start-header-large-tool" type="button" data-clear-format title="مسح تنسيق الخلية">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h11l5 5-8 8H5l-3-3 8-8H3V5Zm7 3-5 5 2 2 5-5-2-2Zm6.5 7.5 5 5-1.5 1.5-5-5 1.5-1.5Z"/></svg><span>مسح التنسيق</span>
                </button>
              </div>
              <span class="start-header-ribbon-caption">الحافظة</span>
            </section>
            <section class="start-header-ribbon-group start-header-font-group">
              <div class="start-header-ribbon-controls start-header-font-controls">
                <label class="start-header-tool-field start-header-font-name">نوع الخط
                  <select id="start-header-font-family">
                    <option value="Arial">Arial</option><option value="Tahoma">Tahoma</option><option value="Amiri">Amiri</option><option value="Cairo">Cairo</option><option value="Traditional Arabic">Traditional Arabic</option><option value="Times New Roman">Times New Roman</option>
                  </select>
                </label>
                <div class="start-header-font-size-control" aria-label="حجم الخط">
                  <button type="button" data-font-size-step="-1" title="تصغير حجم الخط" aria-label="تصغير حجم الخط">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>
                  </button>
                  <input id="start-header-font-size" type="number" min="6" max="96" aria-label="حجم الخط">
                  <button type="button" data-font-size-step="1" title="تكبير حجم الخط" aria-label="تكبير حجم الخط">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
                  </button>
                </div>
                <div class="start-header-format-buttons start-header-font-format">
                  <button type="button" data-format="bold" title="عريض" aria-label="عريض"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h7a5 5 0 0 1 2.8 9.1A5 5 0 0 1 14 22H6V4Zm3 3v5h4a2.5 2.5 0 0 0 0-5H9Zm0 8v4h5a2 2 0 0 0 0-4H9Z"/></svg></button>
                  <button type="button" data-format="italic" title="مائل" aria-label="مائل"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3h7v2h-2.5L13 19H16v2H6v-2h3l5.5-14H11V3h3Z"/></svg></button>
                  <button type="button" data-format="underline" title="تسطير" aria-label="تسطير"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h3v8a3 3 0 0 0 6 0V3h3v8a6 6 0 0 1-12 0V3ZM4 20h16v2H4z"/></svg></button>
                  <button type="button" data-format="lineThrough" title="يتوسطه خط" aria-label="يتوسطه خط"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11h16v2H4zM8 4h8v2H8zM7 18h10v2H7z"/></svg></button>
                </div>
                <label class="start-header-tool-color start-header-color-tool">لون الخط<input id="start-header-text-color" type="color" aria-label="لون الخط"></label>
                <label class="start-header-tool-color start-header-color-tool">تمييز النص<input id="start-header-text-background" type="color" aria-label="لون تمييز النص"></label>
              </div>
              <span class="start-header-ribbon-caption">الخط</span>
            </section>
            <section class="start-header-ribbon-group start-header-paragraph-group">
              <div class="start-header-ribbon-controls">
                <div class="start-header-format-buttons start-header-align-buttons" aria-label="محاذاة النص">
                  <button type="button" data-align="right" title="محاذاة لليمين" aria-label="محاذاة لليمين"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h18v2H3zm6 4h12v2H9zm-6 4h18v2H3zm6 4h12v2H9zm-6 4h18v2H3z"/></svg></button>
                  <button type="button" data-align="center" title="توسيط" aria-label="توسيط"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h18v2H3zm4 4h10v2H7zm-4 4h18v2H3zm4 4h10v2H7zm-4 4h18v2H3z"/></svg></button>
                  <button type="button" data-align="left" title="محاذاة لليسار" aria-label="محاذاة لليسار"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h18v2H3zM3 8h12v2H3zm0 4h18v2H3zm0 4h12v2H3zm0 4h18v2H3z"/></svg></button>
                  <button type="button" data-align="justify" title="ضبط" aria-label="ضبط"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h18v2H3zm0 4h18v2H3zm0 4h18v2H3zm0 4h18v2H3zm0 4h18v2H3z"/></svg></button>
                </div>
                <label class="start-header-tool-field">اتجاه النص<select id="start-header-text-direction"><option value="rtl">يمين إلى يسار</option><option value="ltr">يسار إلى يمين</option></select></label>
                <label class="start-header-tool-field">تباعد الأسطر<select id="start-header-line-height"><option value="1">مفرد</option><option value="1.15">1.15</option><option value="1.5">1.5</option><option value="2">مزدوج</option><option value="2.5">2.5</option></select></label>
                <div class="start-header-indent-tools" aria-label="مسافة بادئة">
                  <button type="button" data-indent="-1" title="تقليل المسافة البادئة" aria-label="تقليل المسافة البادئة"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18v2H3zm0 4h11v2H3zm0 4h18v2H3zm0 4h11v2H3zm0 4h18v2H3zM3 10l5 3-5 3v-6Z"/></svg></button>
                  <button type="button" data-indent="1" title="زيادة المسافة البادئة" aria-label="زيادة المسافة البادئة"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18v2H3zm0 4h11v2H3zm0 4h18v2H3zm0 4h11v2H3zm0 4h18v2H3zM8 10l-5 3 5 3v-6Z"/></svg></button>
                </div>
              </div>
              <span class="start-header-ribbon-caption">فقرة</span>
            </section>
          </div>
          <div class="start-header-tab-panel" data-ribbon-panel="insert" hidden>
            <section class="start-header-ribbon-group">
              <div class="start-header-ribbon-controls">
                <button class="start-header-large-tool" id="start-header-image-button" type="button" title="إدراج صورة من الجهاز"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 19V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2ZM5 5h14v9l-3.5-3.5-4 4L9 12l-4 5V5Zm3 4a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z"/></svg><span>صورة</span></button>
                <button class="start-header-large-tool" id="start-header-text-button" type="button" title="تحويل الخلية إلى نص"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v3H4zm6 5h4v11h-4zm-4 0h12v2H6z"/></svg><span>نص</span></button>
                <input id="start-header-image-input" type="file" accept="image/*" hidden>
              </div><span class="start-header-ribbon-caption">الصور والنص</span>
            </section>
            <section class="start-header-ribbon-group">
              <div class="start-header-ribbon-controls">
                <label class="start-header-tool-field">عدد الأعمدة<input id="start-header-column-count" type="number" min="1" max="8"></label>
                <label class="start-header-tool-field">صفوف العمود<input id="start-header-row-count" type="number" min="1" max="8"></label>
              </div><span class="start-header-ribbon-caption">بنية الجدول</span>
            </section>
          </div>
          <div class="start-header-tab-panel" data-ribbon-panel="layout" hidden>
            <section class="start-header-ribbon-group">
              <div class="start-header-ribbon-controls">
                <label class="start-header-tool-field">علوي (ملم)<input data-text-margin="top" type="number" min="0" max="100"></label>
                <label class="start-header-tool-field">سفلي (ملم)<input data-text-margin="bottom" type="number" min="0" max="100"></label>
                <label class="start-header-tool-field">أيمن (ملم)<input data-text-margin="right" type="number" min="0" max="100"></label>
                <label class="start-header-tool-field">أيسر (ملم)<input data-text-margin="left" type="number" min="0" max="100"></label>
              </div><span class="start-header-ribbon-caption">هوامش الخلية</span>
            </section>
            <section class="start-header-ribbon-group">
              <div class="start-header-ribbon-controls">
                <label class="start-header-tool-field">ارتفاع الصف (ملم)<input id="start-header-cell-height" type="number" min="0" max="300" step="1"></label>
                <label class="start-header-tool-field">محاذاة رأسية<select id="start-header-vertical-align"><option value="flex-start">أعلى</option><option value="center">وسط</option><option value="flex-end">أسفل</option></select></label>
              </div><span class="start-header-ribbon-caption">حجم ومحاذاة الخلية</span>
            </section>
          </div>
          <div class="start-header-tab-panel" data-ribbon-panel="design" hidden>
            <section class="start-header-ribbon-group">
              <div class="start-header-ribbon-controls">
                <label class="start-header-tool-check"><input id="start-header-border-enabled" type="checkbox"> إظهار الحدود</label>
                <label class="start-header-tool-field">نمط الحدود<select id="start-header-border-style"><option value="solid">متصل</option><option value="dashed">متقطع</option><option value="dotted">منقط</option><option value="double">مزدوج</option></select></label>
                <label class="start-header-tool-color">لون الحدود<input id="start-header-border-color" type="color"></label>
                <label class="start-header-tool-field">سماكة الحدود<select id="start-header-border-width"><option value="1">رفيع</option><option value="2">متوسط</option><option value="3">عريض</option><option value="4">سميك</option></select></label>
                <label class="start-header-tool-color">تظليل الخلية<input id="start-header-cell-background" type="color"></label>
              </div><span class="start-header-ribbon-caption">حدود وتظليل</span>
            </section>
          </div>
        </nav>
        <main class="start-header-workspace">
          <div class="start-header-paper-scroll"><div class="start-header-paper" id="start-header-paper" aria-label="ورقة الترويسة"></div></div>
          <p class="start-header-selection-hint" id="start-header-selection-hint">حدد خلية من الورقة لتعديل محتواها وتنسيقها.</p>
        </main>`;

      const paper = document.getElementById("start-header-paper");
      const columnCountInput = document.getElementById("start-header-column-count");
      const rowCountInput = document.getElementById("start-header-row-count");
      const fontFamilyInput = document.getElementById("start-header-font-family");
      const fontSizeInput = document.getElementById("start-header-font-size");
      const textColorInput = document.getElementById("start-header-text-color");
      const textBackgroundInput = document.getElementById("start-header-text-background");
      const textDirectionInput = document.getElementById("start-header-text-direction");
      const lineHeightInput = document.getElementById("start-header-line-height");
      const borderEnabledInput = document.getElementById("start-header-border-enabled");
      const borderColorInput = document.getElementById("start-header-border-color");
      const borderWidthInput = document.getElementById("start-header-border-width");
      const cellBackgroundInput = document.getElementById("start-header-cell-background");
      const borderStyleInput = document.getElementById("start-header-border-style");
      const cellHeightInput = document.getElementById("start-header-cell-height");
      const verticalAlignInput = document.getElementById("start-header-vertical-align");
      const imageInput = document.getElementById("start-header-image-input");
      const marginInputs = [...app.querySelectorAll("[data-text-margin]")];

      /* يجهز خصائص تنسيق الخلية مع دعم بيانات القوالب القديمة. */
      function getCellStyle(cell) {
        if (!cell.typography) cell.typography = { ...headerData.typography };
        if (!cell.textMargins) cell.textMargins = { ...headerData.textMargins };
        if (!cell.textStyle) cell.textStyle = {
          fontFamily: "Arial", color: "#202b3c", backgroundColor: "#ffffff", textBackground: "#ffffff",
          bold: Number(cell.typography.fontWeight) >= 600, italic: false, underline: false,
          lineThrough: false, textAlign: "right", direction: "rtl"
        };
        if (cell.border.width === undefined) cell.border.width = 1;
        if (!cell.layout) cell.layout = { minHeightMm: 0, verticalAlign: "flex-start" };
        return cell;
      }
      function getSelectedCell() { return headerData.columns[selectedCell.column]?.rows[selectedCell.row] || null; }
      function setTab(tab) {
        app.querySelectorAll("[data-ribbon-tab]").forEach((button) => {
          const active = button.dataset.ribbonTab === tab;
          button.classList.toggle("is-active", active);
          button.setAttribute("aria-selected", String(active));
        });
        app.querySelectorAll("[data-ribbon-panel]").forEach((panel) => { panel.hidden = panel.dataset.ribbonPanel !== tab; });
      }

      /* يزامن أدوات الشريط مع خصائص الخلية النشطة. */
      function selectCell(columnIndex, rowIndex) {
        selectedCell = { column: columnIndex, row: rowIndex };
        const cell = getCellStyle(getSelectedCell());
        if (!cell) return;
        columnCountInput.value = String(headerData.columnCount);
        rowCountInput.value = String(headerData.columns[columnIndex].rows.length);
        fontFamilyInput.value = cell.textStyle.fontFamily;
        fontSizeInput.value = String(cell.typography.fontSize);
        textColorInput.value = cell.textStyle.color;
        textBackgroundInput.value = cell.textStyle.textBackground || "#ffffff";
        textDirectionInput.value = cell.textStyle.direction;
        lineHeightInput.value = String(cell.typography.lineHeight);
        marginInputs.forEach((input) => { input.value = String(cell.textMargins[input.dataset.textMargin] ?? 6); });
        borderEnabledInput.checked = cell.border.enabled;
        borderColorInput.value = cell.border.color;
        borderWidthInput.value = String(cell.border.width || 1);
        cellBackgroundInput.value = cell.textStyle.backgroundColor || "#ffffff";
        borderStyleInput.value = cell.border.style || "solid";
        cellHeightInput.value = String(cell.layout.minHeightMm || 0);
        verticalAlignInput.value = cell.layout.verticalAlign || "flex-start";
        paper.querySelectorAll(".start-header-sheet-cell").forEach((element) => element.classList.toggle("is-selected",
          Number(element.dataset.column) === columnIndex && Number(element.dataset.row) === rowIndex));
        app.querySelectorAll("[data-format]").forEach((button) => button.classList.toggle("is-pressed", Boolean(cell.textStyle[button.dataset.format])));
        app.querySelectorAll("[data-align]").forEach((button) => button.classList.toggle("is-pressed", cell.textStyle.textAlign === button.dataset.align));
        document.getElementById("start-header-selection-hint").textContent = "الخلية المحددة: العمود " + (columnIndex + 1) + "، الصف " + (rowIndex + 1);
      }

      /* يطبق الخط والفقرة والهوامش والحدود على الخلية. */
      function applyCellPresentation(cell, cellElement, editor) {
        cellElement.style.border = cell.border.enabled ? cell.border.width + "px " + (cell.border.style || "solid") + " " + cell.border.color : "1px solid transparent";
        cellElement.style.backgroundColor = cell.textStyle.backgroundColor || "#ffffff";
        cellElement.style.minHeight = cell.layout?.minHeightMm > 0 ? cell.layout.minHeightMm + "mm" : "0";
        cellElement.style.alignItems = cell.layout?.verticalAlign || "flex-start";
        cellElement.style.padding = [cell.textMargins.top, cell.textMargins.right, cell.textMargins.bottom, cell.textMargins.left]
          .map((value) => value * 96 / 25.4 + "px").join(" ");
        if (!editor) return;
        editor.style.fontFamily = cell.textStyle.fontFamily;
        editor.style.fontSize = cell.typography.fontSize + "px";
        editor.style.fontWeight = cell.textStyle.bold ? "700" : "400";
        editor.style.fontStyle = cell.textStyle.italic ? "italic" : "normal";
        editor.style.textDecoration = [cell.textStyle.underline ? "underline" : "", cell.textStyle.lineThrough ? "line-through" : ""].filter(Boolean).join(" ") || "none";
        editor.style.color = cell.textStyle.color;
        editor.style.backgroundColor = cell.textStyle.textBackground || "transparent";
        editor.style.textAlign = cell.textStyle.textAlign;
        editor.style.direction = cell.textStyle.direction;
        editor.style.lineHeight = String(cell.typography.lineHeight);
        editor.style.textIndent = Math.max(0, Number(cell.textStyle.textIndent) || 0) + "px";
      }
      /* يجعل ارتفاع محرر النص تلقائياً وفق النص المكتوب. */
      function resizeEditor(editor) {
        editor.style.height = "auto";
        editor.style.height = Math.max(editor.scrollHeight, 24) + "px";
      }
      function renderSheet() {
        paper.replaceChildren();
        paper.style.width = paperWidthMm + "mm";
        paper.style.minWidth = paperWidthMm + "mm";
        paper.style.gridTemplateColumns = "repeat(" + headerData.columnCount + ", minmax(0, 1fr))";
        headerData.columns.forEach((column, columnIndex) => {
          const columnElement = document.createElement("div");
          columnElement.className = "start-header-sheet-column";
          column.rows.forEach((cell, rowIndex) => {
            getCellStyle(cell);
            const cellElement = document.createElement("div");
            cellElement.className = "start-header-sheet-cell";
            cellElement.dataset.column = String(columnIndex);
            cellElement.dataset.row = String(rowIndex);
            let editor = null;
            if (cell.type === "image" && cell.imageDataUrl) {
              const image = document.createElement("img");
              image.className = "start-header-sheet-image";
              image.src = cell.imageDataUrl;
              image.alt = "صورة الخلية";
              cellElement.append(image);
            } else {
              editor = document.createElement("div");
              editor.className = "start-header-sheet-text";
              editor.contentEditable = "true";
              editor.setAttribute("role", "textbox");
              editor.setAttribute("aria-multiline", "true");
              editor.setAttribute("aria-label", "محتوى العمود " + (columnIndex + 1) + " الصف " + (rowIndex + 1));
              editor.textContent = cell.text;
              editor.dataset.placeholder = "اكتب هنا";
              editor.addEventListener("focus", () => selectCell(columnIndex, rowIndex));
              editor.addEventListener("input", () => { cell.text = editor.innerText.replace(/\n$/, ""); resizeEditor(editor); });
              cellElement.append(editor);
            }
            applyCellPresentation(cell, cellElement, editor);
            if (editor) requestAnimationFrame(() => resizeEditor(editor));
            cellElement.addEventListener("pointerdown", () => selectCell(columnIndex, rowIndex));
            columnElement.append(cellElement);
          });
          paper.append(columnElement);
        });
        selectCell(Math.min(selectedCell.column, headerData.columns.length - 1),
          Math.min(selectedCell.row, headerData.columns[Math.min(selectedCell.column, headerData.columns.length - 1)].rows.length - 1));
      }
      function updateSelectedCellStyle() {
        const cell = getCellStyle(getSelectedCell());
        const active = paper.querySelector('.start-header-sheet-cell[data-column="' + selectedCell.column + '"][data-row="' + selectedCell.row + '"]');
        if (cell && active) applyCellPresentation(cell, active, active.querySelector(".start-header-sheet-text"));
      }
      function updateTextStyle(property, value) {
        getCellStyle(getSelectedCell()).textStyle[property] = value;
        updateSelectedCellStyle();
        selectCell(selectedCell.column, selectedCell.row);
      }

      app.querySelectorAll("[data-ribbon-tab]").forEach((button) => button.addEventListener("click", () => setTab(button.dataset.ribbonTab)));
      app.querySelectorAll("[data-format]").forEach((button) => button.addEventListener("click", () => {
        const style = getCellStyle(getSelectedCell()).textStyle;
        updateTextStyle(button.dataset.format, !style[button.dataset.format]);
      }));
      app.querySelectorAll("[data-align]").forEach((button) => button.addEventListener("click", () => updateTextStyle("textAlign", button.dataset.align)));
      columnCountInput.addEventListener("change", () => {
        const count = Math.max(1, Math.min(8, Number(columnCountInput.value) || 1));
        headerData.columns = Array.from({ length: count }, (_, index) => headerData.columns[index] || { rows: [createStartHeaderCell()] });
        headerData.columnCount = count;
        selectedCell.column = Math.min(selectedCell.column, count - 1);
        renderSheet();
      });
      rowCountInput.addEventListener("change", () => {
        const column = headerData.columns[selectedCell.column];
        const count = Math.max(1, Math.min(8, Number(rowCountInput.value) || 1));
        column.rows = Array.from({ length: count }, (_, index) => column.rows[index] || createStartHeaderCell());
        selectedCell.row = Math.min(selectedCell.row, count - 1);
        renderSheet();
      });
      fontFamilyInput.addEventListener("change", () => updateTextStyle("fontFamily", fontFamilyInput.value));
      fontSizeInput.addEventListener("change", () => {
        const cell = getCellStyle(getSelectedCell());
        cell.typography.fontSize = Math.max(6, Math.min(96, Number(fontSizeInput.value) || 14));
        fontSizeInput.value = String(cell.typography.fontSize);
        updateSelectedCellStyle();
      });
      textColorInput.addEventListener("input", () => updateTextStyle("color", textColorInput.value));
      textBackgroundInput.addEventListener("input", () => updateTextStyle("textBackground", textBackgroundInput.value));
      textDirectionInput.addEventListener("change", () => updateTextStyle("direction", textDirectionInput.value));
      app.querySelectorAll("[data-font-size-step]").forEach((button) => button.addEventListener("click", () => {
        const cell = getCellStyle(getSelectedCell());
        cell.typography.fontSize = Math.max(6, Math.min(96, Number(cell.typography.fontSize) + Number(button.dataset.fontSizeStep)));
        updateSelectedCellStyle();
        selectCell(selectedCell.column, selectedCell.row);
      }));
      app.querySelector("[data-clear-format]").addEventListener("click", () => {
        const cell = getCellStyle(getSelectedCell());
        cell.typography.fontSize = 14;
        cell.typography.lineHeight = 1.4;
        cell.textStyle = { fontFamily: "Arial", color: "#202b3c", backgroundColor: "#ffffff", textBackground: "#ffffff", bold: false, italic: false, underline: false, lineThrough: false, textAlign: "right", direction: "rtl", textIndent: 0 };
        updateSelectedCellStyle();
        selectCell(selectedCell.column, selectedCell.row);
      });
      app.querySelectorAll("[data-indent]").forEach((button) => button.addEventListener("click", () => {
        const style = getCellStyle(getSelectedCell()).textStyle;
        style.textIndent = Math.max(0, Math.min(120, (Number(style.textIndent) || 0) + Number(button.dataset.indent) * 10));
        updateSelectedCellStyle();
      }));
      lineHeightInput.addEventListener("change", () => {
        const cell = getCellStyle(getSelectedCell());
        cell.typography.lineHeight = Math.max(0.8, Math.min(3, Number(lineHeightInput.value) || 1.4));
        updateSelectedCellStyle();
      });
      marginInputs.forEach((input) => input.addEventListener("change", () => {
        const cell = getCellStyle(getSelectedCell());
        const side = input.dataset.textMargin;
        cell.textMargins[side] = Math.max(0, Math.min(100, Number(input.value) || 0));
        updateSelectedCellStyle();
      }));
      borderEnabledInput.addEventListener("change", () => { getSelectedCell().border.enabled = borderEnabledInput.checked; updateSelectedCellStyle(); });
      borderColorInput.addEventListener("input", () => { getSelectedCell().border.color = borderColorInput.value; updateSelectedCellStyle(); });
      borderWidthInput.addEventListener("change", () => { getSelectedCell().border.width = Number(borderWidthInput.value) || 1; updateSelectedCellStyle(); });
      borderStyleInput.addEventListener("change", () => { getSelectedCell().border.style = borderStyleInput.value; updateSelectedCellStyle(); });
      cellHeightInput.addEventListener("change", () => {
        const cell = getCellStyle(getSelectedCell());
        cell.layout.minHeightMm = Math.max(0, Math.min(300, Number(cellHeightInput.value) || 0));
        cellHeightInput.value = String(cell.layout.minHeightMm);
        updateSelectedCellStyle();
      });
      verticalAlignInput.addEventListener("change", () => {
        getCellStyle(getSelectedCell()).layout.verticalAlign = verticalAlignInput.value;
        updateSelectedCellStyle();
      });
      cellBackgroundInput.addEventListener("input", () => updateTextStyle("backgroundColor", cellBackgroundInput.value));
      document.getElementById("start-header-image-button").addEventListener("click", () => imageInput.click());
      imageInput.addEventListener("change", () => {
        const file = imageInput.files?.[0];
        if (!file) return;
        if (!file.type.startsWith("image/")) { showToast("اختر ملف صورة صالحاً.", "warning"); imageInput.value = ""; return; }
        const reader = new FileReader();
        reader.onload = () => {
          const cell = getSelectedCell();
          cell.type = "image";
          cell.imageDataUrl = String(reader.result || "");
          renderSheet();
          imageInput.value = "";
        };
        reader.onerror = () => showToast("تعذر قراءة الصورة المحددة.", "error");
        reader.readAsDataURL(file);
      });
      document.getElementById("start-header-text-button").addEventListener("click", () => {
        const cell = getSelectedCell();
        cell.type = "text";
        cell.imageDataUrl = "";
        renderSheet();
        paper.querySelector('.start-header-sheet-cell[data-column="' + selectedCell.column + '"][data-row="' + selectedCell.row + '"] .start-header-sheet-text')?.focus();
      });
      /* يحفظ محتوى الخلايا وتنسيقاتها في سجل القالب الحالي. */
      document.getElementById("start-header-save").addEventListener("click", async () => {
        if (!templateData.id || !templateData.name?.trim()) { showToast("احفظ اسم القالب من بيانات القالب أولاً.", "warning"); return; }
        templateData.startHeader = headerData;
        try {
          await teacherRepository.saveTemplate(templateData);
          showToast("تم حفظ ترويسة البداية بنجاح.", "success");
        } catch (error) {
          console.error("Could not save the start header:", error);
          showToast("تعذر حفظ ترويسة البداية.", "error");
        }
      });
      const returnToEditor = () => renderTemplateEditor(templateData);
      attachPageBackListener(returnToEditor);
      document.getElementById("start-header-back").addEventListener("click", returnToEditor);
    }

    /* تفتح صفحة ترويسة البداية أو تعرض رسالة الأقسام التي لم يحن تنفيذها. */
    function openTemplateSection(section) {
      if (section === "start") {
        renderStartHeaderEditor();
        return;
      }
      const titles = {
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
