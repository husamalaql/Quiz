import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { showToast } from "./components/toast/toast.js";
import { showCustomDialog } from "./components/dialog/custom-dialog.js";
import packageInfo from "../package.json";
import { AuthService } from "./domain/auth/auth-service.js";
import { isBiometricAvailable, authenticateWithBiometrics } from "./platform/biometric.js";

const BIOMETRIC_USERNAME_KEY = "quiz.biometric.username";
const PASSWORD_TYPES = ["text", "numeric-4", "numeric-6"];

/* يوحد عناصر القسم الجديدة مع تحويل بيانات البطاقات القديمة إلى عناصر بسيطة. */
function normalizeStartHeader(source) {
  const value = source && typeof source === "object" ? source : {};
  const legacyCards = Array.isArray(value.cards) ? value.cards : (value.columns || []).flatMap((column) =>
    (column.rows || []).map((cell, index) => ({
      id: "legacy-cell-" + index,
      type: cell.type === "image" ? "image" : "shape",
      text: String(cell.text || ""),
      contentImageDataUrl: String(cell.imageDataUrl || "")
    }))
  );
  const legacyElements = legacyCards.map((card, index) => {
    const isImage = card.type === "image" || Boolean(card.contentImageDataUrl);
    const text = Array.isArray(card.cells)
      ? card.cells.map((cell) => String(cell?.text || "")).filter(Boolean).join("\n")
      : String(card.text || "");
    return {
      id: String(card.id || "legacy-" + (index + 1)),
      type: isImage ? "image" : "text",
      text,
      imageDataUrl: String(card.contentImageDataUrl || ""),
      x: Math.max(0, Number(card.position?.x) || 0),
      y: Math.max(0, Number(card.position?.y) || index * 10),
      width: Math.max(5, Math.min(297, Number(card.layout?.width) || (isImage ? 40 : 60))),
      height: Math.max(5, Math.min(420, Number(card.layout?.height) || (isImage ? 25 : 10))),
      thickness: 0.25
    };
  });
  const sourceElements = Array.isArray(value.elements) ? value.elements : legacyElements;
  const elements = sourceElements.map((element, index) => {
    const type = ["image", "text", "line", "table"].includes(element?.type) ? element.type : "text";
    return {
      id: String(element?.id || "element-" + (index + 1)),
      type,
      text: String(element?.text || ""),
      imageDataUrl: String(element?.imageDataUrl || element?.contentImageDataUrl || ""),
      x: Math.max(0, Math.min(297, Number(element?.x ?? element?.position?.x) || 0)),
      y: Math.max(0, Math.min(420, Number(element?.y ?? element?.position?.y) || 0)),
      width: Math.max(1, Math.min(297, Number(element?.width ?? element?.layout?.width) || (type === "image" ? 40 : 60))),
      height: Math.max(1, Math.min(420, Number(element?.height ?? element?.layout?.height) || (type === "image" ? 25 : 10))),
      thickness: Math.max(0.05, Math.min(10, Number(element?.thickness) || 0.25)),
      rows: type === "table" ? Math.max(1, Math.min(20, Math.floor(Number(element?.rows) || 3))) : undefined,
      columns: type === "table" ? Math.max(1, Math.min(12, Math.floor(Number(element?.columns) || 3))) : undefined,
      cells: type === "table" ? Array.from({ length: Math.max(1, Math.min(20, Math.floor(Number(element?.rows) || 3))) }, (_, row) => Array.from({ length: Math.max(1, Math.min(12, Math.floor(Number(element?.columns) || 3))) }, (_, col) => String(element?.cells?.[row]?.[col] ?? ""))) : undefined,
      widthMode: ["content", "window"].includes(element?.widthMode) ? element.widthMode : "fixed"
    };
  });
  return { elements };
}

/* يدير تسجيل الدخول ولوحة التحكم والإعدادات ويربطها بخدمات المصادقة والتحديث. */
export function startApplication(teacherRepository, updateService) {
  const authService = new AuthService(teacherRepository);
  const app = document.getElementById("app");
  let currentTeacher = null;
  let pendingUpdate = false;
  let checkingUpdate = false;
  let settingsBackListener = null;
  let settingsBackListenerToken = 0;
  let activeTemplateActionsMenuCleanup = null;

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
          <p class="auth-version">الاصدار : ${packageInfo.version}</p>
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
      if (label?.isConnected) label.textContent = "الاصدار : " + version;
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
        card.addEventListener("click", () => openTemplateActions(template, card));
        list.append(card);
      });
    } catch (error) {
      const list = document.getElementById("templates-list");
      if (list) list.textContent = "تعذر تحميل القوالب المحفوظة.";
      showToast("تعذر تحميل القوالب.", "error");
    }
  }

  /* يغلق قائمة إجراءات القالب ويزيل مستمعاتها المؤقتة. */
  function closeTemplateActionsMenu() {
    if (activeTemplateActionsMenuCleanup) {
      activeTemplateActionsMenuCleanup();
      activeTemplateActionsMenuCleanup = null;
    }
  }

  /* يعرض قائمة عائمة بجوار بطاقة القالب وينفذ الإجراء المختار. */
  function openTemplateActions(template, anchor) {
    closeTemplateActionsMenu();
    const menu = document.createElement("div");
    menu.className = "template-actions-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "إجراءات القالب");

    const actions = [
      { label: "تحرير", value: "edit" },
      { label: "تصدير", value: "export" },
      { label: "استيراد", value: "import" },
      { label: "حذف", value: "delete", danger: true }
    ];
    actions.forEach((action) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "template-actions-item" + (action.danger ? " is-danger" : "");
      button.textContent = action.label;
      button.setAttribute("role", "menuitem");
      button.addEventListener("click", () => {
        closeTemplateActionsMenu();
        if (action.value === "edit") {
          renderTemplateEditor(template);
        } else if (action.value === "export") {
          exportTemplate(template);
        } else if (action.value === "import") {
          chooseTemplateImportFile(template);
        } else if (action.value === "delete") {
          confirmTemplateDeletion(template);
        }
      });
      menu.append(button);
    });

    document.body.append(menu);
    const anchorRect = anchor.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const left = Math.max(8, Math.min(anchorRect.right - menuRect.width, window.innerWidth - menuRect.width - 8));
    let top = anchorRect.bottom + 6;
    if (top + menuRect.height > window.innerHeight - 8) {
      top = anchorRect.top - menuRect.height - 6;
    }
    menu.style.left = Math.max(8, left) + "px";
    menu.style.top = Math.max(8, top) + "px";

    const onOutsidePointer = (event) => {
      if (!menu.contains(event.target) && !anchor.contains(event.target)) closeTemplateActionsMenu();
    };
    const onKeyDown = (event) => {
      if (event.key === "Escape") closeTemplateActionsMenu();
    };
    const onViewportChange = () => closeTemplateActionsMenu();
    document.addEventListener("pointerdown", onOutsidePointer, true);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onViewportChange, true);
    window.addEventListener("resize", onViewportChange);
    activeTemplateActionsMenuCleanup = () => {
      menu.remove();
      document.removeEventListener("pointerdown", onOutsidePointer, true);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onViewportChange, true);
      window.removeEventListener("resize", onViewportChange);
    };
  }

  /* يطلب تأكيد الحذف ثم يحذف القالب ويعيد تحميل القائمة. */
  async function confirmTemplateDeletion(template) {
    const confirmation = await showCustomDialog({
      title: "تأكيد حذف القالب",
      message: "هل تريد حذف القالب «" + template.name + "»؟ لا يمكن التراجع عن هذا الإجراء.",
      type: "warning",
      actions: [
        { label: "حذف القالب", value: "confirm", type: "danger" },
        { label: "إلغاء", value: "cancel" }
      ]
    });
    if (confirmation !== "confirm") return;
    try {
      await teacherRepository.deleteTemplate(template.id);
      showToast("تم حذف القالب.", "success");
      await renderTemplateLibrary();
    } catch (error) {
      console.error("Could not delete template:", error);
      showToast("تعذر حذف القالب.", "error");
    }
  }

  /* ينشئ نسخة JSON من القالب ويحفظها في مستندات الجهاز أو ينزلها في المتصفح. */
  async function exportTemplate(template) {
    const safeName = String(template.name || "template")
      .trim()
      .replace(/[\\/:*?"<>|]+/g, "-")
      .replace(/\s+/g, "-") || "template";
    const fileName = "quiz-template-" + safeName + ".json";
    const fileContent = JSON.stringify({
      format: "quiz-template",
      schemaVersion: 2,
      template: {
        name: template.name,
        paperSize: template.paperSize,
        margins: template.margins,
        startHeader: template.startHeader,
        questions: template.questions,
        endHeader: template.endHeader,
        continuation: template.continuation
      }
    }, null, 2);

    try {
      if (Capacitor.isNativePlatform()) {
        await Filesystem.writeFile({
          path: "Quiz Templates/" + fileName,
          data: fileContent,
          directory: Directory.Documents,
          encoding: Encoding.UTF8,
          recursive: true
        });
        showToast("تم تصدير القالب إلى مجلد المستندات داخل Quiz Templates.", "success");
        return;
      }

      const file = new Blob([fileContent], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast("تم تجهيز ملف القالب للتنزيل.", "success");
    } catch (error) {
      console.error("Could not export template:", error);
      showToast("تعذر تصدير القالب إلى التخزين.", "error");
    }
  }

  /* يفتح منتقي الملفات ويستبدل بيانات القالب الحالي بعد التحقق من الملف المستورد. */
  function chooseTemplateImportFile(currentTemplate) {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.hidden = true;
    const cleanup = () => input.remove();

    input.addEventListener("cancel", cleanup, { once: true });
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      cleanup();
      if (!file) return;

      try {
        const parsed = JSON.parse(await file.text());
        const imported = parsed?.format === "quiz-template" ? parsed.template : parsed;
        if (!imported || typeof imported !== "object" || Array.isArray(imported)) {
          throw new Error("invalid-template");
        }
        if (typeof imported.name !== "string" || !imported.name.trim()) {
          throw new Error("invalid-name");
        }
        if (!["A3", "A4", "A5"].includes(imported.paperSize)) {
          throw new Error("invalid-paper-size");
        }
        if (!imported.margins || typeof imported.margins !== "object" || Array.isArray(imported.margins)) {
          throw new Error("invalid-margins");
        }
        if (!imported.startHeader || typeof imported.startHeader !== "object" || Array.isArray(imported.startHeader)) {
          throw new Error("invalid-header");
        }

        const margins = {};
        for (const side of ["top", "bottom", "right", "left"]) {
          const value = imported.margins[side] ?? 10;
          if (value === "" || !Number.isFinite(Number(value)) || Number(value) < 0) {
            throw new Error("invalid-margin");
          }
          margins[side] = String(Number(value));
        }

        const replacement = {
          id: currentTemplate.id,
          name: imported.name.trim(),
          paperSize: imported.paperSize,
          margins,
          startHeader: normalizeStartHeader(imported.startHeader),
          questions: normalizeStartHeader(imported.questions),
          endHeader: normalizeStartHeader(imported.endHeader || imported.grades),
          continuation: {
            firstPage: normalizeStartHeader(imported.continuation?.firstPage),
            secondPage: normalizeStartHeader(imported.continuation?.secondPage)
          }
        };
        await teacherRepository.saveTemplate(replacement);
        showToast("تم استبدال بيانات القالب بالملف المستورد.", "success");
        await renderTemplateLibrary();
      } catch (error) {
        console.error("Could not import template:", error);
        showToast("ملف القالب غير صالح أو تعذر استيراده. لم تتغير بيانات القالب الحالي.", "error");
      }
    }, { once: true });

    document.body.append(input);
    input.click();
  }

  /* ينشئ قالباً جديداً أو يفتح بيانات قالب محفوظ مع الحفاظ على إعداداته. */
  function renderTemplateEditor(savedTemplate = null) {
    /* ينشئ قسماً جديداً فارغاً وفق نموذج العناصر البسيط. */
    function createDefaultStartHeader() {
      return { elements: [] };
    }



    const templateData = savedTemplate ? {
      ...savedTemplate,
      margins: { top: "10", bottom: "10", right: "10", left: "10", ...(savedTemplate.margins || {}) },
      startHeader: normalizeStartHeader(savedTemplate.startHeader),
      questions: normalizeStartHeader(savedTemplate.questions),
      endHeader: normalizeStartHeader(savedTemplate.endHeader || savedTemplate.grades),
      continuation: {
        firstPage: normalizeStartHeader(savedTemplate.continuation?.firstPage),
        secondPage: normalizeStartHeader(savedTemplate.continuation?.secondPage)
      }
    } : {
      id: null,
      name: "",
      paperSize: "A4",
      margins: { top: "10", bottom: "10", right: "10", left: "10" },
      startHeader: createDefaultStartHeader(),
      questions: createDefaultStartHeader(),
      endHeader: createDefaultStartHeader(),
      continuation: {
        firstPage: createDefaultStartHeader(),
        secondPage: createDefaultStartHeader()
      }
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
          <button class="settings-action-button" data-template-section="grades">تحرير ترويسة النهاية (الدرجات)</button>
        </div>
      </main>`;
    attachPageBackListener(renderTemplateLibrary);
    document.getElementById("template-editor-back").addEventListener("click", renderTemplateLibrary);
    document.getElementById("template-data-button").addEventListener("click", openTemplateData);
    document.getElementById("template-preview").addEventListener("click", () => renderTemplatePreview(templateData, () => renderTemplateEditor(templateData)));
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

    /* تعرض محرر القسم المحدد وتدير بطاقاته ومحتواه وأبعاده. */
    /* تعرض قسمي يتبع في ورقتين مستقلتين داخل صفحة تحرير واحدة. */
    function renderTemplateSectionEditor(sectionKey = "start", continuationPart = "firstPage") {
      if (sectionKey !== "continuation") {
        renderTemplateSectionEditorInstance(sectionKey, continuationPart, app);
        return;
      }
      app.className = "template-continuation-editors-page";
      app.innerHTML = `
        <header class="settings-toolbar continuation-editors-topbar">
          <button class="dashboard-toolbar-button" id="continuation-editor-save" type="button" aria-label="حفظ القسمين" title="حفظ القسمين">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3h12l4 4v14H3V3h2Z"/><path d="M7 3v6h10V3M7 21v-8h10v8"/></svg>
          </button>
          <h1>تحرير ترويسة يتبع</h1>
          <button class="dashboard-toolbar-button" id="continuation-editor-back" type="button" aria-label="العودة" title="العودة">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6 9 12 15 18M9 12H21"/></svg>
          </button>
        </header>
        <nav class="continuation-shared-toolbar" id="continuation-shared-toolbar" aria-label="أدوات تحرير القسم"></nav>
        <main class="template-continuation-editors">
          <section class="template-continuation-editor" id="continuation-first-editor"><div class="continuation-editor-instance"></div></section>
          <section class="template-continuation-editor" id="continuation-second-editor"><div class="continuation-editor-instance"></div></section>
        </main>`;
      const firstEditor = app.querySelector("#continuation-first-editor .continuation-editor-instance");
      const secondEditor = app.querySelector("#continuation-second-editor .continuation-editor-instance");
      const sharedToolbar = app.querySelector("#continuation-shared-toolbar");
      renderTemplateSectionEditorInstance("continuation", "firstPage", firstEditor, sharedToolbar, true);
      renderTemplateSectionEditorInstance("continuation", "secondPage", secondEditor, sharedToolbar, false);
      app.querySelector("#continuation-editor-save").addEventListener("click", async () => {
        if (!templateData.id || !templateData.name?.trim()) {
          showToast("احفظ اسم القالب من بيانات القالب أولاً.", "warning");
          return;
        }
        try {
          await teacherRepository.saveTemplate(templateData);
          showToast("تم حفظ القسمين بنجاح.", "success");
        } catch (error) {
          console.error("Could not save continuation sections:", error);
          showToast("تعذر حفظ القسمين.", "error");
        }
      });
      const returnToEditor = () => {
        firstEditor.cleanup?.();
        secondEditor.cleanup?.();
        renderTemplateEditor(templateData);
      };
      attachPageBackListener(returnToEditor);
      app.querySelector("#continuation-editor-back").addEventListener("click", returnToEditor);
    }

    function renderTemplateSectionEditorInstance(sectionKey = "start", continuationPart = "firstPage", editorRoot = app, sharedToolbarHost = null, activateInitially = false) {
      const editor = editorRoot;
      const sectionTitles = { start: "ترويسة البداية", question: "الأسئلة", continuation: "ترويسة يتبع", grades: "ترويسة النهاية" };
      const sectionProperty = { start: "startHeader", question: "questions", grades: "endHeader" }[sectionKey];
      const sectionSource = sectionKey === "continuation"
        ? (templateData.continuation[continuationPart] || {})
        : (templateData[sectionProperty] || {});
      const sectionData = normalizeStartHeader(sectionSource);
      if (sectionKey === "continuation") templateData.continuation[continuationPart] = sectionData;
      else templateData[sectionProperty] = sectionData;
      let selectedElementId = null;
      let pendingImageElementId = null;
      const paperDimensionsMm = ({ A3: [297, 420], A4: [210, 297], A5: [148, 210] })[templateData.paperSize] || [210, 297];
      const paperWidthMm = paperDimensionsMm[0];
      const pageMarginsMm = Object.fromEntries(["top", "right", "bottom", "left"].map((side) => [
        side, Math.max(0, Number.isFinite(Number(templateData.margins?.[side])) ? Number(templateData.margins[side]) : 10)
      ]));
      const usableWidthMm = Math.max(1, paperWidthMm - pageMarginsMm.left - pageMarginsMm.right);
      const editorBaseHeightMm = sectionKey === "question" ? 30 : 10;
      const sectionUsesTopMargin = sectionKey === "start" || (sectionKey === "continuation" && continuationPart === "secondPage");
      const sectionUsesBottomMargin = sectionKey === "grades" || (sectionKey === "continuation" && continuationPart === "firstPage");
      const sectionEdgeMarginMm = sectionUsesTopMargin ? pageMarginsMm.top : (sectionUsesBottomMargin ? pageMarginsMm.bottom : 0);
      let currentEditorHeightPx = (editorBaseHeightMm + sectionEdgeMarginMm) * 96 / 25.4;
      let paperZoom = 1;
      let userAdjustedZoom = false;

      editor.className = "template-start-header-page";
      editor.innerHTML = `
        <header class="settings-toolbar start-header-topbar">
          <button class="dashboard-toolbar-button" id="start-header-save" type="button" aria-label="حفظ القسم" title="حفظ القسم">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3h12l4 4v14H3V3h2Z"/><path d="M7 3v6h10V3M7 21v-8h10v8"/></svg>
          </button>
          <h1>تحرير ${sectionTitles[sectionKey] || "القسم"}</h1>
          <button class="dashboard-toolbar-button" id="start-header-back" type="button" aria-label="العودة" title="العودة">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6 9 12 15 18M9 12H21"/></svg>
          </button>
        </header>
        <nav class="element-editor-toolbar" aria-label="شريط الإضافات والأدوات">
          <section class="element-toolbar-group element-insert-group" aria-label="الإضافات">
            <span class="element-toolbar-title">الإضافات</span>
            <div class="element-insert-toolbar">
              <button type="button" class="element-tool-button" data-element-action="image" aria-label="إضافة صورة" title="إضافة صورة"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg></button>
              <button type="button" class="element-tool-button" data-element-action="text" aria-label="مربع نص" title="مربع نص"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16M12 5v14M8 19h8"/></svg></button>
              <button type="button" class="element-tool-button" data-element-action="table" aria-label="إضافة جدول" title="إضافة جدول"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="1"/><path d="M3 10h18M3 15h18M9 4v16M15 4v16"/></svg></button>
              <button type="button" class="element-tool-button" data-element-action="line" aria-label="خط أو تسطير" title="خط أو تسطير"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16"/></svg></button>
            </div>
          </section>
          <section class="element-toolbar-group element-tools-group" aria-label="الأدوات">
            <span class="element-toolbar-title">الأدوات</span>
            <div class="element-selection-toolbar" id="element-selection-toolbar">
              <button type="button" class="element-tool-button element-delete-button" data-element-action="delete" aria-label="حذف المكون" title="حذف المكون" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14M10 10v6M14 10v6"/></svg></button>
              <button type="button" class="element-tool-button" data-element-action="dimensions" aria-label="أبعاد المكون" title="أبعاد المكون" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M4 12h16M12 4v16"/></svg></button>
            </div>
          </section>
          <input id="section-element-image-input" type="file" accept="image/*" hidden>
        </nav>
        <main class="card-designer-workspace">
          <div class="card-designer-paper-scroll" id="card-designer-paper-scroll">
            <div class="card-designer-paper-stage" id="card-designer-paper-stage">
              <section class="card-designer-paper" id="card-designer-paper" aria-label="ورقة الاختبار كاملة">
                <div class="card-designer-header-area" id="card-designer-header-area">
                  <div class="card-designer-header-content" id="card-designer-header-content"></div>
                </div>
              </section>
            </div>
          </div>
        </main>`;
      const paper = editor.querySelector("#card-designer-paper");
      const paperScroll = editor.querySelector("#card-designer-paper-scroll");
      const paperStage = editor.querySelector("#card-designer-paper-stage");
      const headerArea = editor.querySelector("#card-designer-header-area");
      const headerContent = editor.querySelector("#card-designer-header-content");
      const toolbar = editor.querySelector(".element-editor-toolbar");
      const selectionToolbar = editor.querySelector("#element-selection-toolbar");
      const imageInput = editor.querySelector("#section-element-image-input");
      const paperWidthPx = paperWidthMm * 96 / 25.4;
      headerContent.style.position = "relative";
      headerContent.style.width = "100%";
      headerContent.style.minHeight = editorBaseHeightMm + "mm";
      headerContent.style.overflow = "hidden";
      paper.style.width = paperWidthPx + "px";
      paper.style.height = currentEditorHeightPx + "px";
      paper.style.maxWidth = "none";
      headerArea.style.padding = `${sectionUsesTopMargin ? pageMarginsMm.top : 0}mm ${pageMarginsMm.right}mm ${sectionUsesBottomMargin ? pageMarginsMm.bottom : 0}mm ${pageMarginsMm.left}mm`;
      headerArea.style.display = "flex";
      headerArea.style.flexDirection = "column";
      headerArea.style.justifyContent = sectionUsesBottomMargin ? "flex-end" : "flex-start";
      headerContent.style.marginTop = sectionUsesBottomMargin ? "auto" : "0";
      headerArea.style.minHeight = "0";
      headerArea.style.overflow = "hidden";

      const applyPaperZoom = (nextZoom, focusX, focusY) => {
        const previousZoom = paperZoom;
        const localX = focusX === undefined ? paperScroll.clientWidth / 2 : focusX + paperScroll.scrollLeft;
        const localY = focusY === undefined ? paperScroll.clientHeight / 2 : focusY + paperScroll.scrollTop;
        paperZoom = Math.max(0.35, Math.min(3, nextZoom));
        paper.style.transform = `scale(${paperZoom})`;
        paperStage.style.width = (paperWidthPx * paperZoom) + "px";
        paperStage.style.height = (currentEditorHeightPx * paperZoom) + "px";
        if (focusX !== undefined && focusY !== undefined) {
          paperScroll.scrollLeft = localX * paperZoom / previousZoom - focusX;
          paperScroll.scrollTop = localY * paperZoom / previousZoom - focusY;
        }
      };
      const fitPaperToScreen = () => {
        const availableWidth = Math.max(1, paperScroll.clientWidth - 12);
        const availableHeight = Math.max(1, paperScroll.clientHeight - 12);
        applyPaperZoom(Math.min(availableWidth / paperWidthPx, availableHeight / Math.max(1, currentEditorHeightPx)));
        paperScroll.scrollLeft = 0;
        paperScroll.scrollTop = 0;
      };
      const handlePaperResize = () => { if (!userAdjustedZoom) fitPaperToScreen(); };
      window.addEventListener("resize", handlePaperResize);

      const selectedElement = () => sectionData.elements.find((element) => element.id === selectedElementId) || null;
      function renderSelectionToolbar() {
        const hasSelection = Boolean(selectedElement());
        selectionToolbar.querySelectorAll("[data-element-action]").forEach((button) => {
          button.disabled = !hasSelection;
        });
      }

      function updateSectionHeight() {
        const bottomMm = sectionData.elements.reduce((bottom, element) => {
          const heightMm = element.type === "line" ? element.thickness : element.height;
          return Math.max(bottom, element.y + heightMm);
        }, editorBaseHeightMm);
        const contentHeightMm = Math.max(editorBaseHeightMm, bottomMm);
        headerContent.style.height = contentHeightMm + "mm";
        currentEditorHeightPx = (contentHeightMm + sectionEdgeMarginMm) * 96 / 25.4;
        headerArea.style.height = currentEditorHeightPx + "px";
        paper.style.height = currentEditorHeightPx + "px";
        paperStage.style.height = (currentEditorHeightPx * paperZoom) + "px";
      }

      /* يقيس عرض المحتوى النصي أو الصورة ثم يحفظه بوحدة المليمتر. */
      function measureContentWidth(element, node) {
        if (element.type === "text") {
          const text = node.querySelector(".section-element-text");
          if (!text) return;
          node.style.width = "max-content";
          node.style.maxWidth = Math.max(1, usableWidthMm - element.x) + "mm";
          text.style.width = "max-content";
          text.style.maxWidth = "100%";
          const measuredWidth = node.getBoundingClientRect().width * 25.4 / 96;
          element.width = Math.max(10, Math.min(usableWidthMm - element.x, measuredWidth));
          node.style.width = element.width + "mm";
          text.style.width = "100%";
        } else if (element.type === "image") {
          const image = node.querySelector("img");
          if (image?.naturalWidth && image?.naturalHeight) {
            const naturalWidth = element.height * image.naturalWidth / image.naturalHeight;
            element.width = Math.max(1, Math.min(usableWidthMm - element.x, naturalWidth));
            node.style.width = element.width + "mm";
          }
        }
      }

      /* يضيف مقبض سحب واضحاً للمكون المحدد ويدعم اللمس والفأرة. */
      function attachElementDragHandle(element, node) {
        const handle = document.createElement("button");
        handle.type = "button";
        handle.className = "section-element-drag-handle";
        handle.setAttribute("aria-label", "تحريك المكون");
        handle.title = "اسحب لتحريك المكون";
        handle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5 5 8l3 3M5 8h14M16 19l3-3-3-3m3 3H5M12 3v18M9 6l3-3 3 3M9 18l3 3 3-3"/></svg>';
        handle.addEventListener("click", (event) => event.stopPropagation());
        handle.addEventListener("pointerdown", (event) => {
          event.preventDefault();
          event.stopPropagation();
          selectedElementId = element.id;
          renderSelectionToolbar();
          const startX = event.clientX;
          const startY = event.clientY;
          const originX = element.x;
          const originY = element.y;
          const pixelsToMm = 25.4 / (96 * paperZoom);
          handle.setPointerCapture(event.pointerId);
          const move = (moveEvent) => {
            const maxX = element.widthMode === "window" ? 0 : Math.max(0, usableWidthMm - element.width);
            element.x = Math.max(0, Math.min(maxX, originX + (moveEvent.clientX - startX) * pixelsToMm));
            element.y = Math.max(0, Math.min(420, originY + (moveEvent.clientY - startY) * pixelsToMm));
            node.style.left = element.x + "mm";
            node.style.top = element.y + "mm";
            updateSectionHeight();
          };
          const finish = () => {
            handle.removeEventListener("pointermove", move);
            handle.removeEventListener("pointerup", finish);
            handle.removeEventListener("pointercancel", finish);
            if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
          };
          handle.addEventListener("pointermove", move);
          handle.addEventListener("pointerup", finish);
          handle.addEventListener("pointercancel", finish);
        });
        node.append(handle);
      }

      function renderElements() {
        headerContent.innerHTML = "";
        sectionData.elements.forEach((element, index) => {
          const node = document.createElement("div");
          node.className = "section-element section-element-" + element.type + (element.id === selectedElementId ? " is-selected" : "");
          node.dataset.elementId = element.id;
          element.widthMode = ["content", "window"].includes(element.widthMode) ? element.widthMode : "fixed";
          element.x = element.widthMode === "window" ? 0 : Math.max(0, Math.min(element.x, usableWidthMm - 1));
          element.width = element.widthMode === "window"
            ? usableWidthMm
            : Math.max(1, Math.min(element.width, usableWidthMm - element.x));
          node.style.position = "absolute";
          node.style.left = element.x + "mm";
          node.style.top = element.y + "mm";
          node.style.width = element.width + "mm";
          node.style.zIndex = String(index + 1);
          if (element.type === "image") {
            node.style.height = element.height + "mm";
            if (element.imageDataUrl) {
              const image = document.createElement("img");
              image.src = element.imageDataUrl;
              image.alt = "";
              image.draggable = false;
              image.style.display = "block";
              image.style.width = "100%";
              image.style.height = "100%";
              image.style.objectFit = "contain";
              node.append(image);
              if (element.widthMode === "content") image.addEventListener("load", () => measureContentWidth(element, node), { once: true });
            }
          } else if (element.type === "text") {
            node.style.height = element.height + "mm";
            const text = document.createElement("div");
            text.className = "section-element-text";
            text.contentEditable = "true";
            text.setAttribute("role", "textbox");
            text.setAttribute("aria-multiline", "true");
            text.spellcheck = false;
            text.textContent = element.text;
            text.addEventListener("input", () => {
              element.text = text.innerText;
              if (element.widthMode === "content") measureContentWidth(element, node);
              updateSectionHeight();
            });
            node.append(text);
          } else if (element.type === "table") {
            node.style.height = element.height + "mm";
            const table = document.createElement("table");
            table.className = "section-element-table";
            const body = document.createElement("tbody");
            element.cells = Array.from({ length: element.rows }, (_, row) =>
              Array.from({ length: element.columns }, (_, col) => String(element.cells?.[row]?.[col] ?? "")));
            element.cells.forEach((rowValues, rowIndex) => {
              const row = document.createElement("tr");
              rowValues.forEach((value, colIndex) => {
                const cell = document.createElement("td");
                cell.contentEditable = "true";
                cell.setAttribute("role", "textbox");
                cell.setAttribute("aria-label", "الصف " + (rowIndex + 1) + "، العمود " + (colIndex + 1));
                cell.spellcheck = false;
                cell.textContent = value;
                cell.addEventListener("input", () => { element.cells[rowIndex][colIndex] = cell.innerText; });
                row.append(cell);
              });
              body.append(row);
            });
            table.append(body);
            node.append(table);
          } else {
            node.style.height = element.thickness + "mm";
            const line = document.createElement("div");
            line.className = "section-element-line";
            line.style.borderTopWidth = element.thickness + "mm";
            node.append(line);
          }
          node.addEventListener("click", (event) => {
            event.stopPropagation();
            if (selectedElementId === element.id) return;
            selectedElementId = element.id;
            headerContent.querySelectorAll(".section-element").forEach((item) => {
              item.classList.toggle("is-selected", item.dataset.elementId === selectedElementId);
              item.querySelector(".section-element-drag-handle")?.remove();
            });
            attachElementDragHandle(element, node);
            renderSelectionToolbar();
          });
          headerContent.append(node);
          if (element.widthMode === "content") measureContentWidth(element, node);
          if (element.id === selectedElementId) attachElementDragHandle(element, node);
        });
        updateSectionHeight();
        renderSelectionToolbar();
      }

      function addElement(type, tableRows = 0, tableColumns = 0) {
        const last = sectionData.elements[sectionData.elements.length - 1];
        const lastBottom = last
          ? last.y + (last.type === "line" ? last.thickness : last.height)
          : 0;
        const width = type === "image" || type === "line" ? Math.min(40, usableWidthMm) : Math.min(60, usableWidthMm);
        const element = {
          id: type + "-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
          type, text: "", imageDataUrl: "", x: 0,
          y: sectionData.elements.length ? lastBottom + 2 : 0,
          width,
          height: type === "image" ? 25 : type === "table" ? Math.max(18, tableRows * 8) : 10,
          thickness: 0.25,
          rows: type === "table" ? tableRows : undefined,
          columns: type === "table" ? tableColumns : undefined,
          cells: type === "table" ? Array.from({ length: tableRows }, () => Array(tableColumns).fill("")) : undefined,
          widthMode: "fixed"
        };
        sectionData.elements.push(element);
        selectedElementId = element.id;
        renderElements();
        if (type === "image") {
          pendingImageElementId = element.id;
          imageInput.value = "";
          imageInput.click();
        } else if (type === "table") {
          headerContent.querySelector('[data-element-id="' + element.id + '"] td')?.focus();
        }
      }

      /* يطلب عدد صفوف وأعمدة الجدول قبل إضافته إلى الورقة. */
      async function openTableDialog() {
        const body = document.createElement("div");
        body.className = "element-table-dialog";
        const fields = {};
        [["rows", "عدد الصفوف", 3, 1, 20], ["columns", "عدد الأعمدة", 3, 1, 12]].forEach(([key, labelText, value, min, max]) => {
          const wrapper = document.createElement("label");
          wrapper.className = "element-dimensions-field";
          const label = document.createElement("span");
          label.textContent = labelText;
          const input = document.createElement("input");
          input.type = "number";
          input.inputMode = "numeric";
          input.lang = "en";
          input.dir = "ltr";
          input.min = String(min);
          input.max = String(max);
          input.step = "1";
          input.value = String(value);
          wrapper.append(label, input);
          body.append(wrapper);
          fields[key] = input;
        });
        await showCustomDialog({
          title: "إضافة جدول", body, type: "info",
          actions: [
            { label: "إضافة", value: "add", type: "success", onClick: () => {
              const rows = Number(fields.rows.value), columns = Number(fields.columns.value);
              if (!Number.isInteger(rows) || rows < 1 || rows > 20 || !Number.isInteger(columns) || columns < 1 || columns > 12) {
                showToast("أدخل عدداً صحيحاً للصفوف والأعمدة.", "warning");
                return false;
              }
              addElement("table", rows, columns);
              return true;
            }},
            { label: "إلغاء", value: "cancel", type: "secondary" }
          ]
        });
      }

      async function openDimensionsDialog() {
        const element = selectedElement();
        if (!element) {
          showToast("حدد مكوناً أولاً.", "warning");
          return;
        }
        const body = document.createElement("div");
        body.className = "element-dimensions-dialog";
        const fields = {};
        const addField = (key, labelText, value, min, max, step = "1") => {
          const wrapper = document.createElement("label");
          wrapper.className = "element-dimensions-field";
          const label = document.createElement("span");
          label.textContent = labelText;
          const input = document.createElement("input");
          input.type = "number";
          input.inputMode = "decimal";
          input.lang = "en";
          input.dir = "ltr";
          input.min = String(min);
          input.max = String(max);
          input.step = step;
          input.value = String(value);
          wrapper.append(label, input);
          body.append(wrapper);
          fields[key] = input;
        };
        addField("width", "العرض (ملم)", element.width, 1, usableWidthMm, "0.5");
        if (element.type === "line") addField("thickness", "السماكة (ملم)", element.thickness, 0.05, 10, "0.05");
        else addField("height", "الارتفاع (ملم)", element.height, 1, 420, "0.5");
        const modeLabel = document.createElement("label");
        modeLabel.className = "element-dimensions-field element-width-mode-field";
        const modeCaption = document.createElement("span");
        modeCaption.textContent = "طريقة تحديد العرض";
        const modeSelect = document.createElement("select");
        modeSelect.className = "element-width-mode-select";
        [["fixed", "مقاس يدوي"], ["content", "حسب المحتوى"], ["window", "حسب عرض النافذة"]].forEach(([value, label]) => {
          const option = document.createElement("option");
          option.value = value;
          option.textContent = label;
          option.disabled = element.type === "line" && value === "content";
          modeSelect.append(option);
        });
        modeSelect.value = element.widthMode || "fixed";
        modeSelect.addEventListener("change", () => { fields.width.disabled = modeSelect.value !== "fixed"; });
        fields.width.disabled = modeSelect.value !== "fixed";
        modeLabel.append(modeCaption, modeSelect);
        body.append(modeLabel);
        await showCustomDialog({
          title: "أبعاد المكون",
          body,
          type: "info",
          actions: [
            {
              label: "حفظ",
              value: "save",
              type: "success",
              onClick: () => {
                const values = Object.fromEntries(Object.entries(fields).map(([key, input]) => [key, Number(input.value)]));
                const requiredValues = Object.entries(values).filter(([key]) => key !== "width" || modeSelect.value === "fixed");
                if (requiredValues.some(([, value]) => !Number.isFinite(value) || value <= 0)) {
                  showToast("أدخل أبعاداً صحيحة أكبر من صفر.", "warning");
                  return false;
                }
                element.widthMode = modeSelect.value;
                if (element.widthMode === "window") {
                  element.x = 0;
                  element.width = usableWidthMm;
                } else if (element.widthMode === "fixed") {
                  element.width = Math.min(usableWidthMm - element.x, Math.max(1, values.width));
                }
                if (element.type === "line") element.thickness = Math.max(0.05, Math.min(10, values.thickness));
                else element.height = Math.max(1, Math.min(420, values.height));
                renderElements();
                return true;
              }
            },
            { label: "إلغاء", value: "cancel", type: "secondary" }
          ]
        });
      }

      /* يستخدم تفويض الأحداث حتى تعمل أزرار التحديد التي يعاد إنشاؤها ديناميكياً. */
      toolbar.addEventListener("click", (event) => {
        const button = event.target.closest("[data-element-action]");
        if (!button || !toolbar.contains(button)) return;
        const action = button.dataset.elementAction;
        if (action === "image" || action === "text" || action === "line") {
          addElement(action);
          return;
        }
        if (action === "table") {
          void openTableDialog();
          return;
        }
        if (action === "dimensions") {
          void openDimensionsDialog();
          return;
        }
        if (action === "delete" && selectedElementId) {
          sectionData.elements = sectionData.elements.filter((element) => element.id !== selectedElementId);
          selectedElementId = null;
          renderElements();
        }
      });

      imageInput.addEventListener("change", () => {
        const file = imageInput.files?.[0];
        if (!file) return;
        if (!file.type.startsWith("image/")) {
          showToast("اختر ملف صورة صالحاً.", "warning");
          imageInput.value = "";
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          const element = sectionData.elements.find((item) => item.id === pendingImageElementId);
          if (!element) return;
          element.imageDataUrl = String(reader.result || "");
          pendingImageElementId = null;
          imageInput.value = "";
          renderElements();
        };
        reader.onerror = () => showToast("تعذر قراءة الصورة.", "error");
        reader.readAsDataURL(file);
      });

      const activateSection = () => {
        if (!sharedToolbarHost) return;
        if (toolbar.parentElement !== sharedToolbarHost) sharedToolbarHost.replaceChildren(toolbar);
        editor.closest(".template-continuation-editors")?.querySelectorAll(".template-continuation-editor").forEach((item) => {
          item.classList.toggle("is-active-paper", item.contains(paper));
        });
      };
      if (sharedToolbarHost) {
        paperScroll.addEventListener("pointerdown", activateSection);
        if (activateInitially) activateSection();
      }

      renderElements();
      if (sectionKey !== "continuation") {
        editor.querySelector("#start-header-save").addEventListener("click", async () => {
          if (!templateData.id || !templateData.name?.trim()) {
            showToast("احفظ اسم القالب من بيانات القالب أولاً.", "warning");
            return;
          }
          try {
            await teacherRepository.saveTemplate(templateData);
            showToast("تم حفظ القسم بنجاح.", "success");
          } catch (error) {
            console.error("Could not save the template section:", error);
            showToast("تعذر حفظ القسم.", "error");
          }
        });
      }
      const returnToEditor = () => {
        window.removeEventListener("resize", handlePaperResize);
        renderTemplateEditor(templateData);
      };
      if (sectionKey !== "continuation") {
        attachPageBackListener(returnToEditor);
        editor.querySelector("#start-header-back").addEventListener("click", returnToEditor);
      } else {
        editor.cleanup = () => window.removeEventListener("resize", handlePaperResize);
      }

      requestAnimationFrame(fitPaperToScreen);
      let pinchStartDistance = 0;
      let pinchStartZoom = 1;
      const touchDistance = (first, second) => Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY);
      paperScroll.addEventListener("touchstart", (event) => {
        if (event.touches.length === 2) {
          pinchStartDistance = touchDistance(event.touches[0], event.touches[1]);
          pinchStartZoom = paperZoom;
          userAdjustedZoom = true;
        }
      }, { passive: true });
      paperScroll.addEventListener("touchmove", (event) => {
        if (event.touches.length !== 2 || !pinchStartDistance) return;
        event.preventDefault();
        const midpointX = (event.touches[0].clientX + event.touches[1].clientX) / 2;
        const midpointY = (event.touches[0].clientY + event.touches[1].clientY) / 2;
        const rect = paperScroll.getBoundingClientRect();
        applyPaperZoom(pinchStartZoom * touchDistance(event.touches[0], event.touches[1]) / pinchStartDistance,
          midpointX - rect.left, midpointY - rect.top);
      }, { passive: false });
      paperScroll.addEventListener("touchend", (event) => {
        if (event.touches.length < 2) pinchStartDistance = 0;
      }, { passive: true });
    }

    /* يفتح محرر القسم المطابق لقيمة زر القسم في صفحة القالب. */
    function openTemplateSection(section) {
      if (["start", "question", "continuation", "grades"].includes(section)) {
        renderTemplateSectionEditor(section);
      }
    }
  }

  /* يقيس عناصر كل قسم ثم يوزع عناصر الأسئلة الكاملة على صفحات الورقة. */
  async function renderTemplatePreview(template, onBack) {
    const paperSizes = {
      A3: { width: 297, height: 420, maxWidth: 1123 },
      A4: { width: 210, height: 297, maxWidth: 794 },
      A5: { width: 148, height: 210, maxWidth: 560 }
    };
    const paper = paperSizes[template.paperSize] || paperSizes.A4;
    const margins = Object.fromEntries(["top", "right", "bottom", "left"].map((side) => [
      side, Math.max(0, Number.isFinite(Number(template.margins?.[side])) ? Number(template.margins[side]) : 10)
    ]));
    const sections = {
      start: normalizeStartHeader(template.startHeader),
      questions: normalizeStartHeader(template.questions),
      end: normalizeStartHeader(template.endHeader || template.grades),
      continuationFirst: normalizeStartHeader(template.continuation?.firstPage),
      continuationSecond: normalizeStartHeader(template.continuation?.secondPage)
    };
    app.className = "template-preview-page";
    app.innerHTML = `
      <header class="settings-toolbar">
        <span aria-hidden="true"></span><h1>معاينة الورقة</h1>
        <button class="dashboard-toolbar-button" id="template-preview-back" type="button" aria-label="العودة" title="العودة">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6 9 12 15 18M9 12H21"/></svg>
        </button>
      </header>
      <main class="template-preview-content">
        <div class="template-preview-sheet-frame" id="template-preview-sheet-frame">
          <div class="template-preview-pages" id="template-preview-pages"></div>
        </div>
      </main>`;
    const frame = document.getElementById("template-preview-sheet-frame");
    const pages = document.getElementById("template-preview-pages");
    frame.style.maxWidth = paper.maxWidth + "px";
    const physicalWidthPx = paper.width * 96 / 25.4;
    const physicalHeightPx = paper.height * 96 / 25.4;
    const usableWidthMm = Math.max(1, paper.width - margins.left - margins.right);
    const pageScale = Math.min(1, Math.max(0.1, (frame.clientWidth || paper.maxWidth) / physicalWidthPx));
    const images = Object.values(sections).flatMap((section) => section.elements || []).filter((element) => element.type === "image" && element.imageDataUrl);
    await Promise.all(images.map((element) => new Promise((resolve) => {
      const image = new Image();
      image.onload = resolve;
      image.onerror = resolve;
      image.src = element.imageDataUrl;
    })));
    if (!pages.isConnected) return;

    /* يرسم عناصر الصورة والنص والخط وفق الأبعاد والمواضع المحفوظة. */
    function renderElements(section, sectionData) {
      const elements = sectionData.elements || [];
      let bottomMm = 0;
      elements.forEach((element, index) => {
        const node = document.createElement("div");
        node.className = "preview-section-element preview-section-element-" + element.type;
        node.style.position = "absolute";
        node.style.boxSizing = "border-box";
        const elementLeftMm = Math.max(0, Math.min(element.x, usableWidthMm - 1));
        node.style.left = elementLeftMm + "mm";
        node.style.top = Math.max(0, element.y) + "mm";
        node.style.width = Math.max(1, Math.min(element.width, usableWidthMm - elementLeftMm)) + "mm";
        node.style.zIndex = String(index + 1);
        let heightMm = element.height;
        if (element.type === "image") {
          node.style.height = element.height + "mm";
          if (element.imageDataUrl) {
            const image = document.createElement("img");
            image.src = element.imageDataUrl;
            image.alt = "";
            image.style.display = "block";
            image.style.width = "100%";
            image.style.height = "100%";
            image.style.objectFit = "contain";
            node.append(image);
          }
        } else if (element.type === "text") {
          node.style.height = element.height + "mm";
          const text = document.createElement("div");
          text.className = "preview-section-element-text";
          text.textContent = element.text;
          text.style.width = "100%";
          text.style.height = "100%";
          node.append(text);
        } else if (element.type === "table") {
          node.style.height = element.height + "mm";
          const table = document.createElement("table");
          table.className = "preview-section-element-table";
          const body = document.createElement("tbody");
          const rows = Math.max(1, Math.min(20, Number(element.rows) || 3));
          const columns = Math.max(1, Math.min(12, Number(element.columns) || 3));
          Array.from({ length: rows }, (_, rowIndex) => {
            const row = document.createElement("tr");
            Array.from({ length: columns }, (_, colIndex) => {
              const cell = document.createElement("td");
              cell.textContent = String(element.cells?.[rowIndex]?.[colIndex] ?? "");
              row.append(cell);
            });
            body.append(row);
          });
          table.append(body);
          node.append(table);
        } else {
          heightMm = element.thickness;
          node.style.height = heightMm + "mm";
          const line = document.createElement("div");
          line.className = "preview-section-element-line";
          line.style.borderTopWidth = element.thickness + "mm";
          node.append(line);
        }
        bottomMm = Math.max(bottomMm, element.y + heightMm);
        section.append(node);
      });
      const minHeight = Number.parseFloat(section.style.minHeight) || 0;
      section.style.height = Math.max(minHeight, bottomMm) + "mm";
      return Math.max(minHeight, bottomMm);
    }

    /* يقيس ارتفاع عنصر واحد ليبقى السؤال وحدة غير قابلة للتقسيم بين الصفحات. */
    function measureElement(element) {
      if (element.type === "line") return element.thickness;
      return Math.max(1, element.height);
    }

    /* يجمع العناصر المتداخلة رأسياً كوحدة واحدة مع حفظ مواضعها النسبية. */
    function createQuestionBlocks() {
      const elements = sections.questions.elements || [];
      if (!elements.length) return [{ elements: [], height: 30, minHeight: 30, index: 0 }];
      const entries = elements.map((element, index) => ({
        element, index, top: element.y, height: measureElement(element)
      }));
      const ordered = [...entries].sort((a, b) => a.top - b.top || a.index - b.index);
      const groups = [];
      ordered.forEach((entry) => {
        const last = groups[groups.length - 1];
        const bottom = entry.top + entry.height;
        if (last && entry.top < last.bottom) {
          last.entries.push(entry);
          last.bottom = Math.max(last.bottom, bottom);
        } else {
          groups.push({ top: entry.top, bottom, entries: [entry], index: entry.index });
        }
      });
      const blocks = groups.map((group, index) => {
        const nextTop = groups[index + 1]?.top ?? group.bottom;
        const blockHeight = Math.max(group.bottom, nextTop) - group.top;
        return {
          elements: group.entries.map(({ element }) => ({ ...element, y: Math.max(0, element.y - group.top) })),
          height: blockHeight,
          minHeight: blockHeight,
          index: group.index
        };
      });
      blocks.sort((a, b) => a.index - b.index);
      if (blocks.length) {
        blocks[0].height = Math.max(30, blocks[0].height);
        blocks[0].minHeight = blocks[0].height;
      }
      return blocks;
    }

    /* ينشئ قسماً بقياسه الحقيقي مع مساحة الهامش المحددة في المحرر. */
    function makeSection(name, sectionData, minHeight = 10, edgeMargin = 0, alignBottom = false) {
      const section = document.createElement("section");
      section.className = "template-preview-section template-preview-section-" + name;
      section.setAttribute("aria-label", name);
      section.style.position = "relative";
      section.style.boxSizing = "border-box";
      section.style.flex = "0 0 auto";
      section.style.width = usableWidthMm + "mm";
      section.style.marginInline = "auto";
      section.style.minHeight = minHeight + "mm";
      section.style.overflow = "visible";
      if (edgeMargin) section.style[name === "start" || name === "continuation-second" ? "marginTop" : "marginBottom"] = edgeMargin + "mm";
      if (alignBottom) {
        section.style.display = "flex";
        section.style.flexDirection = "column";
        section.style.justifyContent = "flex-end";
      }
      return section;
    }

    /* يبني ورقة كاملة ويثبت الترويسات في مواضعها أعلى وأسفل الورقة. */
    function createPage(pageNumber, pageCount, questionBlocks) {
      const stage = document.createElement("div");
      stage.className = "template-preview-page-stage";
      stage.style.width = physicalWidthPx * pageScale + "px";
      stage.style.height = physicalHeightPx * pageScale + "px";
      stage.style.marginInline = "auto";
      const sheet = document.createElement("div");
      sheet.className = "template-preview-sheet";
      sheet.style.width = physicalWidthPx + "px";
      sheet.style.height = physicalHeightPx + "px";
      sheet.style.transform = "scale(" + pageScale + ")";
      sheet.style.transformOrigin = "top left";
      sheet.style.padding = "0";
      sheet.style.display = "flex";
      sheet.style.flexDirection = "column";
      sheet.style.boxSizing = "border-box";
      sheet.style.overflow = "hidden";
      stage.append(sheet);
      pages.append(stage);
      if (pageNumber === 1) {
        const startSection = makeSection("start", sections.start, 10, margins.top);
        sheet.append(startSection);
        renderElements(startSection, sections.start);
      } else {
        const continuationTop = makeSection("continuation-second", sections.continuationSecond, 10, margins.top);
        sheet.append(continuationTop);
        renderElements(continuationTop, sections.continuationSecond);
      }
      questionBlocks.forEach((block) => {
        const questionSection = document.createElement("section");
        questionSection.className = "template-preview-section template-preview-section-questions";
        questionSection.setAttribute("aria-label", "questions");
        questionSection.style.position = "relative";
        questionSection.style.boxSizing = "border-box";
        questionSection.style.flex = "0 0 auto";
        questionSection.style.width = usableWidthMm + "mm";
        questionSection.style.marginInline = "auto";
        questionSection.style.minHeight = (block.minHeight || 0) + "mm";
        questionSection.style.overflow = "visible";
        sheet.append(questionSection);
        renderElements(questionSection, { elements: block.elements });
      });
      const bottomSpacer = document.createElement("div");
      bottomSpacer.style.flex = "1 1 auto";
      bottomSpacer.style.minHeight = "0";
      sheet.append(bottomSpacer);
      if (pageNumber === pageCount) {
        const endSection = makeSection("end", sections.end, 10, margins.bottom, true);
        sheet.append(endSection);
        renderElements(endSection, sections.end);
      } else {
        const continuationBottom = makeSection("continuation-first", sections.continuationFirst, 10, margins.bottom, true);
        sheet.append(continuationBottom);
        renderElements(continuationBottom, sections.continuationFirst);
      }
    }

    /* يوزع وحدات الأسئلة كاملة دون تقسيمها بين صفحتين. */
    function paginateQuestions(blocks) {
      const startHeight = measureElementSection(sections.start, 10);
      const endHeight = measureElementSection(sections.end, 10);
      const continuationBottomHeight = measureElementSection(sections.continuationFirst, 10);
      const continuationTopHeight = measureElementSection(sections.continuationSecond, 10);
      const pageBodyHeight = paper.height - margins.top - margins.bottom;
      const totalQuestionsHeight = blocks.reduce((sum, block) => sum + block.height, 0);
      const singlePageCapacity = pageBodyHeight - startHeight - endHeight;
      const firstPageCapacity = pageBodyHeight - startHeight - continuationBottomHeight;
      const middlePageCapacity = pageBodyHeight - continuationTopHeight - continuationBottomHeight;
      const lastPageCapacity = pageBodyHeight - continuationTopHeight - endHeight;
      if (blocks.some((block) => block.height > Math.max(firstPageCapacity, middlePageCapacity, lastPageCapacity))) return null;
      if (totalQuestionsHeight <= singlePageCapacity) return [blocks];
      const result = [];
      let cursor = 0;
      let firstUsed = 0;
      while (cursor < blocks.length - 1 && firstUsed + blocks[cursor].height <= firstPageCapacity) {
        firstUsed += blocks[cursor].height;
        cursor += 1;
        if (totalQuestionsHeight - firstUsed <= lastPageCapacity) break;
      }
      result.push(blocks.slice(0, cursor));
      while (blocks.slice(cursor).reduce((sum, block) => sum + block.height, 0) > lastPageCapacity) {
        let used = 0;
        let next = cursor;
        const remainingHeight = blocks.slice(cursor).reduce((sum, block) => sum + block.height, 0);
        while (next < blocks.length - 1 && used + blocks[next].height <= middlePageCapacity) {
          used += blocks[next].height;
          next += 1;
          if (remainingHeight - used <= lastPageCapacity) break;
        }
        if (next === cursor) return null;
        result.push(blocks.slice(cursor, next));
        cursor = next;
      }
      result.push(blocks.slice(cursor));
      return result;
    }

    /* يقيس ارتفاع عناصر القسم بعد تطبيق عرض الورقة نفسه المستخدم في المعاينة. */
    function measureElementSection(sectionData, minHeight) {
      const host = document.createElement("section");
      host.style.cssText = "position:fixed;left:-10000px;top:0;width:" + usableWidthMm + "mm;visibility:hidden;min-height:" + minHeight + "mm;";
      document.body.append(host);
      const height = renderElements(host, sectionData);
      host.remove();
      return height;
    }

    const blocks = createQuestionBlocks();
    const pageGroups = paginateQuestions(blocks);
    if (!pageGroups) showToast("ارتفاع أحد الأسئلة يتجاوز المساحة المتاحة في الورقة.", "error");
    else pageGroups.forEach((group, index) => createPage(index + 1, pageGroups.length, group));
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
