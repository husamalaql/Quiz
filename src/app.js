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

/* يحول اللون السداسي ودرجة الشفافية إلى قيمة RGBA لعرضها في البطاقة. */
function colorWithOpacity(color, opacity = 100) {
  const match = /^#([0-9a-f]{6})$/i.exec(String(color || ""));
  if (!match) return color || "transparent";
  const value = match[1];
  const alpha = Math.max(0, Math.min(100, Number(opacity))) / 100;
  return "rgba(" + parseInt(value.slice(0, 2), 16) + ", " + parseInt(value.slice(2, 4), 16) + ", " + parseInt(value.slice(4, 6), 16) + ", " + alpha + ")";
}

/* يحول بيانات الترويسة القديمة إلى بطاقات مستقلة ويحافظ على محتواها وتنسيقاتها. */
function normalizeStartHeader(source) {
  const value = source && typeof source === "object" ? source : {};
  const legacyCards = (value.columns || []).flatMap((column) => (column.rows || []).map((cell) => ({
    text: String(cell.text || ""),
    contentImageDataUrl: cell.type === "image" ? String(cell.imageDataUrl || "") : "",
    backgroundColor: cell.textStyle?.backgroundColor || "#ffffff",
    backgroundImageDataUrl: "",
    border: {
      enabled: cell.border?.enabled !== false,
      color: cell.border?.color || "#9aa8ba",
      width: [1, 2, 3, 4].includes(Number(cell.border?.width)) ? Number(cell.border.width) : 1,
      style: ["solid", "dashed", "dotted", "double"].includes(cell.border?.style) ? cell.border.style : "solid"
    },
    typography: {
      fontSize: Math.max(6, Math.min(96, Number(cell.typography?.fontSize) || 14)),
      fontWeight: ["400", "500", "600", "700", "800"].includes(String(cell.typography?.fontWeight)) ? String(cell.typography.fontWeight) : (cell.textStyle?.bold ? "700" : "400"),
      direction: cell.textStyle?.direction === "ltr" ? "ltr" : "rtl",
      color: /^#[0-9a-f]{6}$/i.test(cell.textStyle?.color || "") ? cell.textStyle.color : "#202b3c",
      textAlign: ["right", "center", "left", "justify"].includes(cell.textStyle?.textAlign) ? cell.textStyle.textAlign : "right",
      wordSpacing: "normal"
    },
    layout: { widthMode: "auto", width: 60, heightMode: "auto", height: 20 },
    padding: { top: 6, right: 6, bottom: 6, left: 6 },
    margin: { top: 2, right: 2, bottom: 2, left: 2 }
  })));
  const sourceCards = Array.isArray(value.cards) ? value.cards : legacyCards;
  const cards = sourceCards.map((card, index) => ({
    id: String(card.id || "card-" + (index + 1)),
    type: card.type === "image" || (!card.type && card.contentImageDataUrl) ? "image" : "shape",
    text: String(card.text || ""),
    cells: Array.isArray(card.cells) && card.cells.length ? card.cells.map((cell) => ({ text: String(cell?.text || "") })) : [{ text: String(card.text || "") }],
    grid: { rows: Math.max(1, Math.min(12, Number(card.grid?.rows) || 1)), columns: Math.max(1, Math.min(12, Number(card.grid?.columns) || 1)) },
    contentImageDataUrl: String(card.contentImageDataUrl || ""),
    imageFit: ["cover", "contain", "fill", "scale-down"].includes(card.imageFit) ? card.imageFit : "contain",
    imageOpacity: Math.max(0, Math.min(100, Number.isFinite(Number(card.imageOpacity)) ? Number(card.imageOpacity) : 100)),
    backgroundColor: card.backgroundColor === "transparent" ? "transparent" : (/^#[0-9a-f]{6}$/i.test(card.backgroundColor || "") ? card.backgroundColor : "#ffffff"),
    backgroundOpacity: Math.max(0, Math.min(100, Number.isFinite(Number(card.backgroundOpacity)) ? Number(card.backgroundOpacity) : 100)),
    backgroundImageDataUrl: String(card.backgroundImageDataUrl || ""),
    border: {
      enabled: card.border?.enabled !== false,
      color: card.border?.color === "transparent" ? "transparent" : (/^#[0-9a-f]{6}$/i.test(card.border?.color || "") ? card.border.color : "#9aa8ba"),
      width: Math.max(0, Math.min(12, Number(card.border?.width) || 1)),
      opacity: Math.max(0, Math.min(100, Number.isFinite(Number(card.border?.opacity)) ? Number(card.border.opacity) : 100)),
      style: ["solid", "dashed", "dotted", "double"].includes(card.border?.style) ? card.border.style : "solid",
      edges: card.border?.edges && typeof card.border.edges === "object" ? { ...card.border.edges } : {}
    },
    cornerDirection: ["all", "top", "bottom", "right", "left"].includes(card.cornerDirection) ? card.cornerDirection : "all",
    cornerRadiusValue: Math.max(0, Math.min(100, Number(card.cornerRadiusValue ?? card.cornerRadii?.topLeft) || 0)),
    cornerRadii: Object.fromEntries(["topLeft", "topRight", "bottomRight", "bottomLeft"].map((corner) => [
      corner, Math.max(0, Math.min(100, Number.isFinite(Number(card.cornerRadii?.[corner]))
        ? Number(card.cornerRadii[corner])
        : (Number.isFinite(Number(card.cornerRadius)) ? Number(card.cornerRadius) : 0)))
    ])),
    typography: {
      fontSize: Math.max(6, Math.min(96, Number(card.typography?.fontSize) || 14)),
      fontWeight: ["300", "400", "500", "600", "700", "800", "900"].includes(String(card.typography?.fontWeight)) ? String(card.typography.fontWeight) : "400",
      direction: card.typography?.direction === "ltr" ? "ltr" : "rtl",
      color: card.typography?.color === "transparent" ? "transparent" : (/^#[0-9a-f]{6}$/i.test(card.typography?.color || "") ? card.typography.color : "#202b3c"),
      colorOpacity: Math.max(0, Math.min(100, Number.isFinite(Number(card.typography?.colorOpacity)) ? Number(card.typography.colorOpacity) : 100)),
      fontFamily: String(card.typography?.fontFamily || "Arial"),
      lineHeight: Math.max(0.8, Math.min(3, Number(card.typography?.lineHeight) || 1.4)),
      letterSpacing: Math.max(-2, Math.min(20, Number(card.typography?.letterSpacing) || 0)),
      textAlign: ["right", "center", "left", "justify"].includes(card.typography?.textAlign) ? card.typography.textAlign : "right",
      wordSpacing: ["normal", "0.15em", "0.25em", "0.5em", "1em"].includes(card.typography?.wordSpacing) ? card.typography.wordSpacing : "normal"
    },
    numbering: { active: Boolean(card.numbering?.active), type: ["letters", "numbers", "disc", "square", "circle", "empty-square"].includes(card.numbering?.type) ? card.numbering.type : "numbers", value: Math.max(1, Number(card.numbering?.value) || 1) },
    alignment: { horizontal: ["right", "center", "left"].includes(card.alignment?.horizontal) ? card.alignment.horizontal : "right", vertical: ["top", "center", "bottom"].includes(card.alignment?.vertical) ? card.alignment.vertical : "top", distribution: ["height", "content", "first-last"].includes(card.alignment?.distribution) ? card.alignment.distribution : "content" },
    layout: {
      widthMode: card.layout?.widthMode === "fixed" || (card.type === "image" && !card.layout?.widthMode) ? "fixed" : "auto",
      width: Math.max(10, Math.min(297, Number(card.layout?.width) || 60)),
      heightMode: card.layout?.heightMode === "fixed" ? "fixed" : "auto",
      height: Math.max(5, Math.min(300, Number(card.layout?.height) || 20))
    },
    position: card.position && Number.isFinite(Number(card.position.x)) && Number.isFinite(Number(card.position.y))
      ? { x: Math.max(0, Math.min(297, Number(card.position.x))), y: Math.max(0, Math.min(420, Number(card.position.y))) }
      : null,
    padding: Object.fromEntries(["top", "right", "bottom", "left"].map((side) => [side, Math.max(0, Math.min(100, Number(card.padding?.[side]) || 0))])),
    margin: Object.fromEntries(["top", "right", "bottom", "left"].map((side) => [side, Math.max(0, Math.min(100, Number(card.margin?.[side]) || 0))]))
  }));
  return { cards };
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
      const app = editorRoot;
      const sectionTitles = {
        start: "ترويسة البداية",
        question: "الأسئلة",
        continuation: "ترويسة يتبع",
        grades: "ترويسة النهاية"
      };
      const sectionProperty = { start: "startHeader", question: "questions", grades: "endHeader" }[sectionKey];
      const sectionTitle = sectionTitles[sectionKey] || "تحرير القسم";
      const sectionSource = sectionKey === "continuation"
        ? (templateData.continuation[continuationPart] || {})
        : (templateData[sectionProperty] || {});
      const headerData = normalizeStartHeader(sectionSource);
      if (sectionKey === "continuation") templateData.continuation[continuationPart] = headerData;
      else templateData[sectionProperty] = headerData;
      let selectedCardId = headerData.cards[0]?.id || null;
      const paperDimensionsMm = ({ A3: [297, 420], A4: [210, 297], A5: [148, 210] })[templateData.paperSize] || [210, 297];
      const paperWidthMm = paperDimensionsMm[0];
      const paperHeightMm = paperDimensionsMm[1];
      const pageMarginsMm = Object.fromEntries(["top", "right", "bottom", "left"].map((side) => [
        side, Math.max(0, Number.isFinite(Number(templateData.margins?.[side])) ? Number(templateData.margins[side]) : 10)
      ]));
      const usableWidthMm = Math.max(0, paperWidthMm - pageMarginsMm.left - pageMarginsMm.right);
      const icons = {
        add: '<path d="M12 5v14M5 12h14"/>',
        image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
        remove: '<path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14M10 10v6M14 10v6"/>',
        border: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 3v18"/>',
        background: '<path d="M12 3v18M3 12h18"/><circle cx="12" cy="12" r="8"/>',
        text: '<path d="M4 5h16M12 5v14M8 19h8"/>',
        numbering: '<path d="M4 6h2v5M4 11h3M4 15h3M4 19h3M11 7h9M11 12h9M11 17h9"/>',
        align: '<path d="M4 5h16M4 9h10M4 13h16M4 17h10M4 21h16"/>',
        splitH: '<rect x="3" y="3" width="18" height="18"/><path d="M3 12h18"/>',
        splitV: '<rect x="3" y="3" width="18" height="18"/><path d="M12 3v18"/>',
        fit: '<path d="M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5"/>',
        forward: '<path d="M4 12h15M13 6l6 6-6 6"/>',
        backward: '<path d="M20 12H5M11 6l-6 6 6 6"/>',
        widthMode: '<path d="M4 7h16M4 17h16M7 4 4 7l3 3M17 14l3 3-3 3"/>',
        heightMode: '<path d="M7 4v16M17 4v16M4 7l3-3 3 3M14 17l3 3 3-3"/>',
        corners: '<rect x="3" y="3" width="18" height="18" rx="6"/>',
        startNumber: '<path d="M5 5h14M5 12h14M5 19h14"/><path d="m8 3-3 2 3 2"/>',
        continueNumber: '<path d="M4 6h10M4 12h10M4 18h10M18 4v8m-3-3 3 3 3-3"/>',
        endNumber: '<path d="M5 5h14M5 12h14M5 19h14"/><path d="m16 9 4 3-4 3"/>'
      };
      const iconButton = (action, title, path, extra = "") => '<button type="button" class="card-tool-icon ' + extra + '" data-card-tool="' + action + '" title="' + title + '" aria-label="' + title + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + path + '</svg></button>';
      app.className = "template-start-header-page";
      app.innerHTML = `
        <header class="settings-toolbar start-header-topbar">
          <button class="dashboard-toolbar-button" id="start-header-save" type="button" aria-label="حفظ الترويسة" title="حفظ الترويسة">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3h12l4 4v14H3V3h2Z"/><path d="M7 3v6h10V3M7 21v-8h10v8"/></svg>
          </button>
          <h1>تحرير ${sectionTitle}</h1>
          <button class="dashboard-toolbar-button" id="start-header-back" type="button" aria-label="العودة" title="العودة">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6 9 12 15 18M9 12H21"/></svg>
          </button>
        </header>
        <nav class="card-designer-toolbar" aria-label="أدوات تحرير القسم">
          <div class="card-toolbar-groups">
            <section class="card-toolbar-group" aria-label="إدراج">
              <div class="card-toolbar-actions">
                ${iconButton("insert-image", "إدراج صورة", icons.image, "card-tool-primary")}
                ${iconButton("add", "إدراج مربع", icons.add)}
              </div>
            </section>
            <section class="card-toolbar-group" aria-label="تحرير العنصر">
              <div class="card-toolbar-actions">
                ${iconButton("remove", "حذف العنصر", icons.remove)}
                ${iconButton("image-options", "خصائص الصورة", icons.fit)}
                ${iconButton("shape-options", "خصائص المربع", icons.border)}
              </div>
            </section>
            <section class="card-toolbar-group" aria-label="الحدود والألوان">
              <div class="card-toolbar-actions">
                ${iconButton("border", "الحدود", icons.border)}
                ${iconButton("background", "لون الخلفية", icons.background)}
              </div>
            </section>
            <section class="card-toolbar-group" aria-label="الخط">
              <div class="card-toolbar-actions">
                ${iconButton("text", "تنسيق الخط", icons.text)}
                ${iconButton("numbering", "الترقيم", icons.numbering)}
                ${iconButton("align", "المحاذاة والتوزيع", icons.align)}
              </div>
            </section>
            <section class="card-toolbar-group" aria-label="تقسيم المربع">
              <div class="card-toolbar-actions">
                ${iconButton("split-horizontal", "تقسيم أفقي", icons.splitH)}
                ${iconButton("split-vertical", "تقسيم عمودي", icons.splitV)}
              </div>
            </section>
            <section class="card-toolbar-group" aria-label="عرض الورقة">
              <div class="card-toolbar-actions">${iconButton("fit", "ملاءمة الورقة", icons.fit)}</div>
            </section>
          </div>
          <div class="card-tool-panel" id="card-tool-panel" hidden></div>
          <input id="card-background-image-input" type="file" accept="image/*" hidden>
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
      const paper = app.querySelector("#card-designer-paper");
      const paperScroll = app.querySelector("#card-designer-paper-scroll");
      const paperStage = app.querySelector("#card-designer-paper-stage");
      const headerArea = app.querySelector("#card-designer-header-area");
      const headerContent = app.querySelector("#card-designer-header-content");
      const paperWidthPx = paperWidthMm * 96 / 25.4;
      const paperHeightPx = paperHeightMm * 96 / 25.4;
      const editorBaseHeightMm = sectionKey === "question" ? 30 : 10;
      const editorBaseHeightPx = editorBaseHeightMm * 96 / 25.4;
      const sectionUsesTopMargin = sectionKey === "start" || (sectionKey === "continuation" && continuationPart === "secondPage");
      const sectionUsesBottomMargin = sectionKey === "grades" || (sectionKey === "continuation" && continuationPart === "firstPage");
      const sectionEdgeMarginMm = sectionUsesTopMargin ? pageMarginsMm.top : (sectionUsesBottomMargin ? pageMarginsMm.bottom : 0);
      let currentEditorHeightPx = editorBaseHeightPx + sectionEdgeMarginMm * 96 / 25.4;
      let paperZoom = 1;
      let userAdjustedZoom = false;
      headerContent.style.position = "relative";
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
      const getPixelsPerMm = () => paperWidthPx * paperZoom / paperWidthMm;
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
        const fitScale = sectionKey === "continuation"
          ? availableWidth / paperWidthPx
          : Math.min(availableWidth / paperWidthPx, availableHeight / currentEditorHeightPx);
        applyPaperZoom(fitScale);
        paperScroll.scrollLeft = 0;
        paperScroll.scrollTop = 0;
      };
      const handlePaperResize = () => { if (!userAdjustedZoom) fitPaperToScreen(); };
      window.addEventListener("resize", handlePaperResize);
      const panel = app.querySelector("#card-tool-panel");
      const backgroundInput = app.querySelector("#card-background-image-input");
      let activeTool = "";
      let draggedCardId = null;
      const selectedCard = () => headerData.cards.find((card) => card.id === selectedCardId) || null;
      const field = (key, title, type, value, options = {}) => {
        const disabled = options.disabled ? " disabled" : "";
        const bounds = (options.min !== undefined ? ' min="' + options.min + '"' : "") +
          (options.max !== undefined ? ' max="' + options.max + '"' : "") +
          (options.step ? ' step="' + options.step + '"' : "");
        if (type === "select") {
          return '<select class="card-panel-field card-panel-select" data-card-field="' + key +
            '" title="' + title + '" aria-label="' + title + '"' + disabled + '>' +
            options.items.map(([v,t]) => '<option value="' + v + '"' +
              (String(v) === String(value) ? " selected" : "") + '>' + t + '</option>').join("") +
            '</select>';
        }
        return '<input class="card-panel-field card-panel-input" data-card-field="' + key +
          '" type="' + type + '" value="' + String(value ?? "") + '" title="' + title +
          '" aria-label="' + title + '"' + bounds +
          (type === "number" ? ' inputmode="decimal" lang="en" dir="ltr"' : "") + disabled + '>';
      };
      const colorField = (key, title, value, opacity) =>
        '<button type="button" class="card-color-trigger" data-color-field="' + key +
        '" title="' + title + '" aria-label="' + title + '"><span style="background-color:' +
        colorWithOpacity(value, opacity) + '"></span></button>';
      const modeToggle = (key, title, icon, active) =>
        '<button type="button" class="card-mode-toggle' + (active ? " is-active" : "") +
        '" data-card-mode="' + key + '" title="' + title + '" aria-label="' + title +
        '" aria-pressed="' + String(active) + '"><svg viewBox="0 0 24 24" aria-hidden="true">' +
        icons[icon] + '</svg></button>';

      function updateToolbarColorIcon() {
        const button = app.querySelector('[data-card-tool="background"]');
        const card = selectedCard();
        if (button) button.style.color = card ? card.backgroundColor : "#46546a";
      }

      function renderToolPanel() {
        const card = selectedCard();
        if (!activeTool || !card) {
          panel.hidden = true;
          panel.innerHTML = "";
          return;
        }
        panel.hidden = false;
        const borderSettings =
          colorField("border.color", "لون الحدود", card.border.color, card.border.opacity) +
          field("border.width", "سماكة الحدود", "number", card.border.width, { min: 0, max: 12, step: 0.5 }) +
          field("border.style", "نوع الحدود", "select", card.border.style, { items: [["solid","متصل"],["dashed","متقطع"],["dotted","منقط"],["double","مزدوج"]] }) +
          field("border.opacity", "شفافية الحدود", "number", card.border.opacity, { min: 0, max: 100 }) +
          field("cornerDirection", "اتجاه تدوير الزوايا", "select", card.cornerDirection, { items: [["all","كل الزوايا"],["top","العلوية"],["bottom","السفلية"],["right","اليمنى"],["left","اليسرى"]] }) +
          field("cornerRadiusValue", "قيمة التدوير (0 للزاوية الحادة)", "number", card.cornerRadiusValue, { min: 0, max: 100 }) +
          '<span class="card-panel-note">انقر مباشرة على أي ضلع في البطاقة لإضافة الحد أو إزالته.</span>';
        const panels = {
          border: borderSettings,
          background: colorField("backgroundColor", "لون الخلفية", card.backgroundColor, card.backgroundOpacity) +
            field("backgroundOpacity", "شفافية الخلفية", "number", card.backgroundOpacity, { min: 0, max: 100 }),
          text: field("typography.fontFamily", "نوع الخط", "select", card.typography.fontFamily, { items: [["Arial","Arial"],["Tahoma","Tahoma"],["Cairo","Cairo"],["Amiri","Amiri"],["Times New Roman","Times New Roman"],["Courier New","Courier New"]] }) +
            field("typography.fontSize", "حجم الخط", "number", card.typography.fontSize, { min: 6, max: 96 }) +
            field("typography.fontWeight", "سماكة الخط", "select", card.typography.fontWeight, { items: [["300","خفيف"],["400","عادي"],["500","متوسط"],["600","شبه عريض"],["700","عريض"],["800","عريض جداً"],["900","ثقيل"]] }) +
            colorField("typography.color", "لون الخط", card.typography.color, card.typography.colorOpacity) +
            field("typography.direction", "اتجاه النص", "select", card.typography.direction, { items: [["rtl","يمين إلى يسار"],["ltr","يسار إلى يمين"]] }) +
            field("typography.wordSpacing", "تباعد الكلمات", "select", card.typography.wordSpacing, { items: [["normal","عادي"],["0.15em","قليل"],["0.25em","متوسط"],["0.5em","واسع"],["1em","واسع جداً"]] }) +
            field("typography.lineHeight", "تباعد الأسطر", "number", card.typography.lineHeight, { min: 0.8, max: 3, step: 0.1 }) +
            field("typography.letterSpacing", "تمدد الحروف", "number", card.typography.letterSpacing, { min: -2, max: 20, step: 0.1 }),
          "image-options": iconButton("replace-image", "تعديل الصورة", icons.image) +
            field("imageFit", "طريقة عرض الصورة", "select", card.imageFit, { items: [["fill","تمدد"],["scale-down","انكماش"],["contain","حسب المحتوى"]] }) +
            field("imageOpacity", "شفافية الصورة", "number", card.imageOpacity, { min: 0, max: 100 }) +
            field("layout.width", "عرض الصورة", "number", card.layout.width, { min: 1, max: usableWidthMm }) +
            field("layout.height", "ارتفاع الصورة", "number", card.layout.height, { min: 1, max: 300 }),
          "shape-options": colorField("backgroundColor", "لون المربع", card.backgroundColor, card.backgroundOpacity) +
            field("backgroundOpacity", "شفافية المربع", "number", card.backgroundOpacity, { min: 0, max: 100 }) +
            field("grid.rows", "عدد الصفوف", "number", card.grid.rows, { min: 1, max: 12 }) +
            field("grid.columns", "عدد الأعمدة", "number", card.grid.columns, { min: 1, max: 12 }) +
            field("cornerDirection", "اتجاه تدوير الزوايا", "select", card.cornerDirection, { items: [["all","كل الزوايا"],["top","العلوية"],["bottom","السفلية"],["right","اليمنى"],["left","اليسرى"]] }) +
            field("cornerRadiusValue", "قيمة التدوير", "number", card.cornerRadiusValue, { min: 0, max: 100 }),
          numbering: '<span class="card-numbering-current">' + (() => { const previous = headerData.cards.slice(0, headerData.cards.indexOf(card)).reverse().find((item) => item.numbering?.active); const current = card.numbering.active ? card.numbering : previous?.numbering; const names = { letters: "حروف", numbers: "أرقام", disc: "●", square: "■", circle: "○", "empty-square": "□" }; return current ? "الترقيم الحالي: " + names[current.type] + " - " + current.value : "لا يوجد ترقيم نشط"; })() + '</span>' +
            '<div class="card-numbering-actions">' +
            ['continue','end','start'].map((action) => '<button type="button" class="card-tool-icon" data-numbering-action="' + action + '" title="' + ({continue:'متابعة الترقيم',end:'إنهاء الترقيم',start:'بدء ترقيم'})[action] + '" aria-label="' + ({continue:'متابعة الترقيم',end:'إنهاء الترقيم',start:'بدء ترقيم'})[action] + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + ({continue:icons.continueNumber,end:icons.endNumber,start:icons.startNumber})[action] + '</svg></button>').join('') +
            '</div>' +
            field("numbering.type", "نمط الترقيم", "select", card.numbering.type, { items: [["letters","حروف"],["numbers","أرقام"],["disc","●"],["square","■"],["circle","○"],["empty-square","□"]] }) +
            field("numbering.value", "رقم البداية", "number", card.numbering.value, { min: 1, max: 9999 }),
          align: field("alignment.horizontal", "المحاذاة الأفقية", "select", card.alignment.horizontal, { items: [["right","يمين"],["center","توسيط"],["left","يسار"]] }) +
            field("alignment.vertical", "المحاذاة العمودية", "select", card.alignment.vertical, { items: [["top","أعلى"],["center","توسيط"],["bottom","أسفل"]] }) +
            field("alignment.distribution", "التوزيع", "select", card.alignment.distribution, { items: [["height","حسب الارتفاع"],["content","حسب المحتوى"],["first-last","حسب أول وآخر مكوّن"]] })
        };
        panel.innerHTML = panels[activeTool] || "";
      }

      /* تفتح نافذة اختيار اللون وتطبق اللون وشفافيته على الخاصية المحددة. */
      async function openColorPicker(fieldPath) {
        const card = selectedCard();
        if (!card) return;
        const parts = fieldPath.split(".");
        let target = card;
        for (const part of parts.slice(0, -1)) target = target[part];
        const colorKey = parts[parts.length - 1];
        const opacityKey = fieldPath === "backgroundColor" ? "backgroundOpacity" :
          fieldPath === "border.color" ? "opacity" : "colorOpacity";
        let selectedColor = target[colorKey] || "#ffffff";
        const body = document.createElement("div");
        body.className = "card-color-dialog";
        const palette = document.createElement("div");
        palette.className = "card-color-palette";
        const colors = [
          "#000000","#262626","#404040","#595959","#737373","#8c8c8c","#a6a6a6","#bfbfbf","#d9d9d9","#f2f2f2","#ffffff",
          "#7f1d1d","#991b1b","#b91c1c","#dc2626","#ef4444","#f87171","#fecaca",
          "#7c2d12","#9a3412","#c2410c","#ea580c","#f97316","#fb923c","#fed7aa",
          "#78350f","#92400e","#b45309","#d97706","#f59e0b","#fbbf24","#fef3c7",
          "#365314","#3f6212","#4d7c0f","#65a30d","#84cc16","#a3e635","#ecfccb",
          "#14532d","#166534","#15803d","#16a34a","#22c55e","#86efac","#dcfce7",
          "#134e4a","#115e59","#0f766e","#0d9488","#14b8a6","#5eead4","#ccfbf1",
          "#164e63","#075985","#0369a1","#0284c7","#0ea5e9","#7dd3fc","#e0f2fe",
          "#1e3a8a","#1d4ed8","#2563eb","#3b82f6","#60a5fa","#bfdbfe",
          "#312e81","#4338ca","#4f46e5","#6366f1","#818cf8","#c7d2fe",
          "#581c87","#6b21a8","#7e22ce","#9333ea","#a855f7","#d8b4fe",
          "#831843","#9d174d","#be185d","#db2777","#ec4899","#f9a8d4",
          "#44403c","#57534e","#78716c","#a8a29e","#d6d3d1"
        ];
        colors.forEach((color) => {
          const swatch = document.createElement("button");
          swatch.type = "button";
          swatch.className = "card-color-preset";
          swatch.dataset.presetColor = color;
          swatch.style.backgroundColor = color;
          swatch.setAttribute("aria-label", color);
          palette.append(swatch);
        });
        const noColor = document.createElement("button");
        noColor.type = "button";
        noColor.className = "card-color-none";
        noColor.textContent = "بدون لون";
        noColor.dataset.presetColor = "transparent";
        palette.append(noColor);
        const controls = document.createElement("div");
        controls.className = "card-color-dialog-controls";
        const colorLabel = document.createElement("label");
        colorLabel.className = "card-color-dialog-label";
        colorLabel.textContent = "اختيار لون مخصص";
        const colorInput = document.createElement("input");
        colorInput.type = "color";
        colorInput.value = selectedColor === "transparent" ? "#ffffff" : selectedColor;
        colorInput.setAttribute("aria-label", "اختيار لون مخصص");
        const opacityLabel = document.createElement("label");
        opacityLabel.className = "card-color-dialog-label";
        opacityLabel.textContent = "الشفافية";
        const opacityInput = document.createElement("input");
        opacityInput.type = "range";
        opacityInput.min = "0";
        opacityInput.max = "100";
        opacityInput.step = "1";
        opacityInput.value = String(target[opacityKey] ?? 100);
        opacityInput.dir = "ltr";
        const opacityValue = document.createElement("output");
        opacityValue.className = "card-color-opacity-value";
        const preview = document.createElement("span");
        preview.className = "card-color-dialog-preview";
        const updatePreview = () => {
          preview.style.backgroundColor = selectedColor === "transparent" ? "transparent" : colorWithOpacity(colorInput.value, opacityInput.value);
          opacityValue.textContent = opacityInput.value + "%";
        };
        palette.addEventListener("click", (event) => {
          const swatch = event.target.closest("[data-preset-color]");
          if (!swatch) return;
          selectedColor = swatch.dataset.presetColor;
          if (selectedColor !== "transparent") colorInput.value = selectedColor;
          updatePreview();
        });
        colorInput.addEventListener("input", () => { selectedColor = colorInput.value; updatePreview(); });
        opacityInput.addEventListener("input", updatePreview);
        controls.append(colorLabel, colorInput, opacityLabel, opacityInput, opacityValue, preview);
        body.append(palette, controls);
        updatePreview();
        const result = await showCustomDialog({
          title: "اختيار اللون",
          body,
          type: "info",
          actions: [
            { label: "اعتماد", value: "save", type: "success" },
            { label: "إلغاء", value: "cancel", type: "secondary" }
          ]
        });
        if (result !== "save") return;
        target[colorKey] = selectedColor;
        target[opacityKey] = Number(opacityInput.value);
        if (fieldPath === "backgroundColor") card.backgroundImageDataUrl = "";
        renderCards();
        renderToolPanel();
      }
      function applyCardField(input) {
        const card = selectedCard();
        if (!card) return;
        const parts = input.dataset.cardField.split(".");
        let target = card;
        for (const part of parts.slice(0, -1)) target = target[part];
        const key = parts[parts.length - 1];
        let value = input.type === "number" ? Number(input.value) : input.value;
        if (input.type === "number" && !Number.isFinite(value)) return;
        if (input.dataset.cardField === "numbering.active") value = value === "1";
        if (parts[0] === "cornerRadii") value = Math.max(0, Math.min(100, value));
        if (input.dataset.cardField === "cornerRadiusValue") {
          const sides = { all: ["topLeft","topRight","bottomRight","bottomLeft"], top: ["topLeft","topRight"], bottom: ["bottomLeft","bottomRight"], right: ["topRight","bottomRight"], left: ["topLeft","bottomLeft"] };
          (sides[card.cornerDirection] || sides.all).forEach((corner) => { card.cornerRadii[corner] = Math.max(0, Math.min(100, value)); });
        }
        if (parts[0] === "grid") value = Math.max(1, Math.min(12, Math.round(value)));
        if (parts[0] === "layout") value = Math.max(1, Math.min(300, value));
        target[key] = value;
        if (parts[0] === "layout") {
          const maxCardWidthMm = Math.max(1, usableWidthMm - card.margin.left - card.margin.right);
          card.layout.width = Math.max(1, Math.min(maxCardWidthMm, Number(card.layout.width) || 60));
          card.layout.height = Math.max(5, Math.min(300, Number(card.layout.height) || 20));
        }
        if (input.dataset.cardField === "backgroundColor") card.backgroundImageDataUrl = "";
        renderCards();
        renderToolPanel();
      }
      /* يحسب الحد الأدنى لارتفاع القسم ثم يمدده تلقائياً لاحتواء جميع البطاقات. */
      function updateHeaderContentHeight() {
        const contentBottomMm = [...headerContent.querySelectorAll(".header-design-card")].reduce((bottom, item) => {
          const marginBottom = Number.parseFloat(getComputedStyle(item).marginBottom) || 0;
          return Math.max(bottom, (item.offsetTop + item.offsetHeight + marginBottom) * 25.4 / 96);
        }, 0);
        const sectionContentHeightMm = Math.max(editorBaseHeightMm, contentBottomMm);
        headerContent.style.minHeight = editorBaseHeightMm + "mm";
        headerContent.style.height = sectionContentHeightMm + "mm";
        currentEditorHeightPx = (sectionContentHeightMm + sectionEdgeMarginMm) * 96 / 25.4;
        headerArea.style.height = currentEditorHeightPx + "px";
        paper.style.height = currentEditorHeightPx + "px";
        paperStage.style.height = (currentEditorHeightPx * paperZoom) + "px";
      }

      function renderCards() {
        headerContent.innerHTML = "";
        headerContent.style.minHeight = "0";
        headerData.cards.forEach((card, index) => {
          const element = document.createElement("article");
          element.className = "header-design-card" + (card.id === selectedCardId ? " is-selected" : "");
          element.dataset.cardId = card.id;
          element.draggable = true;
          const moveHandle = document.createElement("button");
          moveHandle.type = "button";
          moveHandle.className = "header-card-move-handle";
          moveHandle.title = "تحريك البطاقة";
          moveHandle.setAttribute("aria-label", "تحريك البطاقة");
          moveHandle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18M3 12h18M8 7l4-4 4 4M8 17l4 4 4-4M7 8l-4 4 4 4M17 8l4 4-4 4"/></svg>';
          moveHandle.addEventListener("pointerdown", (event) => {
            event.preventDefault();
            event.stopPropagation();
            selectedCardId = card.id;
            paper.querySelectorAll(".header-design-card").forEach((item) =>
              item.classList.toggle("is-selected", item.dataset.cardId === selectedCardId));
            renderToolPanel();
            const areaRect = headerContent.getBoundingClientRect();
            const cardRect = element.getBoundingClientRect();
            const pixelsPerMm = getPixelsPerMm();
            const startX = card.position?.x ?? ((cardRect.left - areaRect.left) / pixelsPerMm - card.margin.left);
            const startY = card.position?.y ?? (cardRect.top - areaRect.top) / pixelsPerMm;
            const pointerX = event.clientX;
            const pointerY = event.clientY;
            const pointerId = event.pointerId;
            moveHandle.setPointerCapture(pointerId);
            const move = (moveEvent) => {
              if (moveEvent.pointerId !== pointerId) return;
              const cardWidthMm = element.getBoundingClientRect().width / pixelsPerMm;
              const maxX = Math.max(0, usableWidthMm - cardWidthMm - card.margin.left - card.margin.right);
              card.position = {
                x: Math.max(0, Math.min(maxX, Math.round((startX + (moveEvent.clientX - pointerX) / pixelsPerMm) * 10) / 10)),
                y: Math.max(0, Math.round((startY + (moveEvent.clientY - pointerY) / pixelsPerMm) * 10) / 10)
              };
              element.style.position = "absolute";
              element.style.left = card.position.x + "mm";
              element.style.top = card.position.y + "mm";
              updateHeaderContentHeight();
            };
            const finish = (finishEvent) => {
              if (finishEvent.pointerId !== pointerId) return;
              moveHandle.removeEventListener("pointermove", move);
              moveHandle.removeEventListener("pointerup", finish);
              moveHandle.removeEventListener("pointercancel", finish);
              if (moveHandle.hasPointerCapture(pointerId)) moveHandle.releasePointerCapture(pointerId);
              renderCards();
              renderToolPanel();
            };
            moveHandle.addEventListener("pointermove", move);
            moveHandle.addEventListener("pointerup", finish);
            moveHandle.addEventListener("pointercancel", finish);
          });
          element.append(moveHandle);
          element.style.backgroundColor = colorWithOpacity(card.backgroundColor, card.backgroundOpacity);
          if (card.backgroundImageDataUrl) element.style.backgroundImage = 'url("' + card.backgroundImageDataUrl + '")';
          element.style.border = "none";
          element.style.borderRadius = [card.cornerRadii.topLeft, card.cornerRadii.topRight, card.cornerRadii.bottomRight, card.cornerRadii.bottomLeft].map((value) => value + "px").join(" ");
          element.style.zIndex = String(index + 1);
          if (card.position) {
            element.style.position = "absolute";
            element.style.left = card.position.x + "mm";
            element.style.top = card.position.y + "mm";
          }
          element.style.padding = [card.padding.top,card.padding.right,card.padding.bottom,card.padding.left].map((v)=>v+"mm").join(" ");
          element.style.margin = [card.margin.top,card.margin.right,card.margin.bottom,card.margin.left].map((v)=>v+"mm").join(" ");
          const maxCardWidthMm = Math.max(1, usableWidthMm - card.margin.left - card.margin.right);
          element.style.maxWidth = maxCardWidthMm + "mm";
          element.style.width = card.layout.widthMode === "fixed" ? Math.min(card.layout.width, maxCardWidthMm) + "mm" : "fit-content";
          element.style.minWidth = card.layout.widthMode === "auto" ? Math.min(30, maxCardWidthMm) + "mm" : "0";
          element.style.height = card.layout.heightMode === "fixed" ? card.layout.height + "mm" : "auto";
          element.style.color = colorWithOpacity(card.typography.color, card.typography.colorOpacity);
          element.style.fontSize = card.typography.fontSize + "px";
          element.style.fontWeight = card.typography.fontWeight;
          element.style.direction = card.typography.direction;
          element.style.textAlign = card.typography.textAlign;
          element.style.wordSpacing = card.typography.wordSpacing;
          element.style.fontFamily = card.typography.fontFamily;
          element.style.lineHeight = String(card.typography.lineHeight);
          element.style.letterSpacing = card.typography.letterSpacing + "px";
          const rows = Math.max(1, Number(card.grid?.rows) || 1);
          const columns = Math.max(1, Number(card.grid?.columns) || 1);
          const edgeOn = (key) => Object.prototype.hasOwnProperty.call(card.border.edges || {}, key)
            ? Boolean(card.border.edges[key]) : card.border.enabled;
          const grid = document.createElement("div");
          grid.className = "header-card-grid";
          grid.style.gridTemplateColumns = "repeat(" + columns + ", minmax(0, 1fr))";
          grid.style.gridTemplateRows = "repeat(" + rows + ", minmax(18px, auto))";
          grid.style.width = "100%";
          grid.style.minHeight = card.layout.heightMode === "fixed" ? "100%" : "0";
          grid.style.alignContent = card.alignment.distribution === "height" || card.alignment.distribution === "first-last" ? "space-between" : card.alignment.distribution === "content" ? "space-around" : "start";
          if (card.type === "image") {
            const cell = document.createElement("div");
            cell.className = "header-card-grid-cell";
            cell.style.display = "flex";
            cell.style.flexDirection = "column";
            const edgeSides = [["top","h:0:0"],["right","v:0:1"],["bottom","h:1:0"],["left","v:0:0"]];
            edgeSides.forEach(([side, key]) => {
              if (edgeOn(key) && card.border.width > 0) {
                cell.style["border" + side[0].toUpperCase() + side.slice(1)] =
                  card.border.width + "px " + card.border.style + " " + colorWithOpacity(card.border.color, card.border.opacity);
              }
              const edge = document.createElement("button");
              edge.type = "button";
              edge.className = "header-card-edge header-card-edge-" + side + (edgeOn(key) ? " is-on" : "");
              edge.dataset.edgeKey = key;
              edge.dataset.cardId = card.id;
              edge.title = "تبديل الحد";
              edge.setAttribute("aria-label", "تبديل الحد " + side);
              edge.hidden = activeTool !== "border" || card.id !== selectedCardId;
              cell.append(edge);
            });
            const image = document.createElement("img");
            image.className = "header-design-card-content-image is-inserted-image";
            image.src = card.contentImageDataUrl;
            image.alt = "صورة مضافة إلى القالب";
            image.style.width = "100%";
            image.style.height = card.layout.heightMode === "fixed" ? "100%" : (card.previewImageHeightMm || 20) + "mm";
            image.style.maxWidth = "100%";
            image.style.objectFit = card.imageFit === "fill" ? "fill" : card.imageFit;
            image.style.opacity = String(card.imageOpacity / 100);
            if (!card.contentImageDataUrl) {
              image.alt = "لم يتم اختيار صورة";
              image.style.minHeight = "28px";
            }
            image.addEventListener("load", updateHeaderContentHeight, { once: true });
            cell.append(image);
            grid.append(cell);
          } else {
            const cellCount = rows * columns;
            while (card.cells.length < cellCount) card.cells.push({ text: "" });
            card.cells = card.cells.slice(0, cellCount);
            card.cells.forEach((cellData, cellIndex) => {
              const row = Math.floor(cellIndex / columns);
              const column = cellIndex % columns;
              const cell = document.createElement("div");
              cell.className = "header-card-grid-cell";
              cell.style.display = "flex";
              cell.style.flexDirection = "column";
              cell.dataset.cellIndex = String(cellIndex);
              const sides = [
                ["top", "h:" + row + ":" + column],
                ["right", "v:" + row + ":" + (column + 1)],
                ["bottom", "h:" + (row + 1) + ":" + column],
                ["left", "v:" + row + ":" + column]
              ];
              sides.forEach(([side, key]) => {
                if (edgeOn(key) && card.border.width > 0) {
                  cell.style["border" + side[0].toUpperCase() + side.slice(1)] =
                    card.border.width + "px " + card.border.style + " " + colorWithOpacity(card.border.color, card.border.opacity);
                }
                const edge = document.createElement("button");
                edge.type = "button";
                edge.className = "header-card-edge header-card-edge-" + side + (edgeOn(key) ? " is-on" : "");
                edge.dataset.edgeKey = key;
                edge.dataset.cardId = card.id;
                edge.title = "تبديل الحد";
                edge.setAttribute("aria-label", "تبديل الحد " + side);
                edge.hidden = activeTool !== "border";
                cell.append(edge);
              });
              const content = document.createElement("div");
              content.className = "header-design-card-content";
              content.contentEditable = "true";
              content.setAttribute("role", "textbox");
              content.setAttribute("aria-multiline", "true");
              content.setAttribute("data-placeholder", "اكتب محتوى الخلية");
              content.textContent = cellData.text;
              content.style.textAlign = card.alignment.horizontal;
              content.style.alignSelf = card.alignment.vertical === "center" ? "center" : card.alignment.vertical === "bottom" ? "end" : "start";
              if (cellIndex === 0 && card.numbering.active) {
                const marker = document.createElement("span");
                marker.className = "header-card-number-marker";
                const markers = { disc: "●", square: "■", circle: "○", "empty-square": "□" };
                marker.textContent = markers[card.numbering.type] || (card.numbering.type === "letters" ? String.fromCharCode(65 + ((card.numbering.value - 1) % 26)) + "." : String(card.numbering.value) + ".");
                cell.append(marker);
              }
              content.addEventListener("input", () => {
                cellData.text = content.innerText;
                if (cellIndex === 0) card.text = cellData.text;
                updateHeaderContentHeight();
              });
              cell.append(content);
              grid.append(cell);
            });
          }
          element.append(grid);
          element.addEventListener("click", () => {
            if (selectedCardId === card.id) return;
            selectedCardId = card.id;
            if (activeTool === "border") renderCards();
            else paper.querySelectorAll(".header-design-card").forEach((item) => item.classList.toggle("is-selected", item.dataset.cardId === selectedCardId));
            renderToolPanel();
          });
          element.addEventListener("dragstart", (event) => {
            draggedCardId = card.id;
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", card.id);
          });
          element.addEventListener("dragend", () => { draggedCardId = null; });
          element.addEventListener("dragover", (event) => event.preventDefault());
          element.addEventListener("drop", (event) => {
            event.preventDefault();
            if (!draggedCardId || draggedCardId === card.id) return;
            const moved = headerData.cards.find((item) => item.id === draggedCardId);
            if (!moved) return;
            const targetRect = element.getBoundingClientRect();
            const areaRect = headerContent.getBoundingClientRect();
            const pixelsPerMm = getPixelsPerMm();
            moved.position = {
              x: Math.max(0, Math.round(((targetRect.left - areaRect.left) / pixelsPerMm - moved.margin.left) * 10) / 10),
              y: Math.max(0, Math.round((targetRect.top - areaRect.top) / pixelsPerMm * 10) / 10)
            };
            const from = headerData.cards.indexOf(moved);
            headerData.cards.splice(from, 1);
            const targetIndex = headerData.cards.indexOf(card);
            headerData.cards.splice(targetIndex + 1, 0, moved);
            selectedCardId = moved.id;
            draggedCardId = null;
            renderCards();
            renderToolPanel();
          });
          headerContent.append(element);
          if (card.position) {
            const cardWidthMm = element.getBoundingClientRect().width / getPixelsPerMm();
            const maxX = Math.max(0, usableWidthMm - cardWidthMm - card.margin.left - card.margin.right);
            card.position.x = Math.max(0, Math.min(maxX, card.position.x));
            card.position.y = Math.max(0, card.position.y);
            element.style.left = card.position.x + "mm";
            element.style.top = card.position.y + "mm";
          }
        });
        updateHeaderContentHeight();
        if (!headerData.cards.length) {
          const empty = document.createElement("p");
          empty.className = "card-designer-empty";
          empty.textContent = "أضف بطاقة لبدء تصميم هذا القسم.";
          headerContent.append(empty);
        }
      }
      app.querySelectorAll("[data-card-tool]").forEach((button) => button.addEventListener("click", () => {
        const action = button.dataset.cardTool;
        if (action === "fit") {
          userAdjustedZoom = false;
          fitPaperToScreen();
          return;
        }
        if (action === "add") {
          const id = "card-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7);
          const offset = Math.min(headerData.cards.length * 3, 30);
          headerData.cards.push(normalizeStartHeader({ cards: [{ id, type: "shape", position: { x: offset, y: offset } }] }).cards[0]);
          selectedCardId = id;
          activeTool = "shape-options";
          renderCards();
          renderToolPanel();
          return;
        }
        if (action === "insert-image") {
          const id = "image-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7);
          const offset = Math.min(headerData.cards.length * 3, 30);
          headerData.cards.push(normalizeStartHeader({ cards: [{ id, type: "image", position: { x: offset, y: offset } }] }).cards[0]);
          selectedCardId = id;
          activeTool = "image-options";
          renderCards();
          renderToolPanel();
          backgroundInput.click();
          return;
        }
        if (action === "remove") {
          if (!selectedCardId) return;
          headerData.cards = headerData.cards.filter((card) => card.id !== selectedCardId);
          selectedCardId = headerData.cards[0]?.id || null;
          activeTool = "";
          renderCards();
          renderToolPanel();
          return;
        }
        if (action === "split-horizontal" || action === "split-vertical") {
          const card = selectedCard();
          if (!card || card.type === "image") return;
          const key = action === "split-horizontal" ? "rows" : "columns";
          if (card.grid[key] >= 12) {
            showToast("تم الوصول إلى الحد الأقصى لتقسيم الخلايا.", "warning");
            return;
          }
          card.grid[key] += 1;
          renderCards();
          activeTool = "shape-options";
          renderToolPanel();
          return;
        }
        if (action === "forward" || action === "backward") {
          const index = headerData.cards.findIndex((card) => card.id === selectedCardId);
          const next = index + (action === "forward" ? 1 : -1);
          if (index >= 0 && next >= 0 && next < headerData.cards.length) {
            const [moved] = headerData.cards.splice(index, 1);
            headerData.cards.splice(next, 0, moved);
            renderCards();
            renderToolPanel();
          }
          return;
        }
        if (["border", "background", "text", "image-options", "shape-options", "numbering", "align"].includes(action)) {
          const card = selectedCard();
          if (!card) {
            showToast("حدد عنصراً أولاً.", "warning");
            return;
          }
          if (action === "image-options" && card.type !== "image") {
            showToast("حدد صورة لتحرير خصائصها.", "warning");
            return;
          }
          if (action === "shape-options" && card.type === "image") {
            showToast("حدد مربعاً لتحرير خصائصه.", "warning");
            return;
          }
          activeTool = activeTool === action ? "" : action;
          renderCards();
          renderToolPanel();
        }
      }));
      headerContent.addEventListener("click", (event) => {
        const edge = event.target.closest(".header-card-edge");
        if (!edge || activeTool !== "border") return;
        const card = headerData.cards.find((item) => item.id === edge.dataset.cardId);
        if (!card) return;
        const key = edge.dataset.edgeKey;
        const current = Object.prototype.hasOwnProperty.call(card.border.edges || {}, key)
          ? Boolean(card.border.edges[key]) : card.border.enabled;
        card.border.edges[key] = !current;
        renderCards();
        renderToolPanel();
      });
      panel.addEventListener("click", (event) => {
        const numberingButton = event.target.closest("[data-numbering-action]");
        if (numberingButton) {
          const card = selectedCard();
          if (!card) return;
          const action = numberingButton.dataset.numberingAction;
          if (action === "end") card.numbering.active = false;
          else {
            card.numbering.active = true;
            if (action === "start") card.numbering.value = 1;
            if (action === "continue") {
              const currentIndex = headerData.cards.indexOf(card);
              const previous = headerData.cards.slice(0, currentIndex).reverse().find((item) => item.numbering?.active);
              if (previous) {
                card.numbering.type = previous.numbering.type;
                card.numbering.value = previous.numbering.value + 1;
              }
            }
          }
          renderCards();
          renderToolPanel();
          return;
        }
        const actionButton = event.target.closest("[data-card-tool]");
        if (actionButton?.dataset.cardTool === "replace-image") {
          backgroundInput.click();
          return;
        }
        const colorButton = event.target.closest("[data-color-field]");
        if (colorButton) {
          void openColorPicker(colorButton.dataset.colorField);
          return;
        }
        const modeButton = event.target.closest("[data-card-mode]");
        if (modeButton) {
          const card = selectedCard();
          const parts = modeButton.dataset.cardMode.split(".");
          let target = card;
          for (const part of parts.slice(0, -1)) target = target[part];
          const key = parts[parts.length - 1];
          target[key] = target[key] === "auto" ? "fixed" : "auto";
          renderCards();
          renderToolPanel();
          return;
        }
        const button = event.target.closest("[data-card-tool]");
        if (button?.dataset.cardTool === "choose-background-image") backgroundInput.click();
      });
      panel.addEventListener("change", (event) => {
        if (event.target.matches("[data-card-field]")) applyCardField(event.target);
      });
      panel.addEventListener("input", (event) => {
        if (event.target.matches('input[type="color"][data-card-field]')) applyCardField(event.target);
      });
      backgroundInput.addEventListener("change", () => {
        const file = backgroundInput.files?.[0];
        if (!file) return;
        if (!file.type.startsWith("image/")) { showToast("اختر ملف صورة صالحاً.", "warning"); backgroundInput.value = ""; return; }
        const reader = new FileReader();
        reader.onload = () => {
          const card = selectedCard();
          if (!card) return;
          card.type = "image";
          card.contentImageDataUrl = String(reader.result || "");
          renderCards();
          activeTool = "image-options";
          renderToolPanel();
          backgroundInput.value = "";
        };
        reader.onerror = () => showToast("تعذر قراءة الصورة.", "error");
        reader.readAsDataURL(file);
      });
      renderCards();
      renderToolPanel();
      if (sharedToolbarHost && sectionKey === "continuation") {
        const sectionToolbar = app.querySelector(".card-designer-toolbar");
        const activateSection = () => {
          if (sectionToolbar.parentElement !== sharedToolbarHost) sharedToolbarHost.replaceChildren(sectionToolbar);
          editorRoot.classList.add("is-active-paper");
          const sibling = editorRoot.parentElement?.parentElement?.querySelectorAll(".template-continuation-editor");
          sibling?.forEach((item) => item.classList.toggle("is-active-paper", item === editorRoot.parentElement));
        };
        paperScroll.addEventListener("pointerdown", activateSection);
        if (activateInitially) activateSection();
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
      /* يحفظ بطاقات الترويسة وخصائصها وصورها ضمن بيانات القالب الحالية. */
      if (sectionKey !== "continuation") app.querySelector("#start-header-save").addEventListener("click", async () => {
        if (!templateData.id || !templateData.name?.trim()) { showToast("احفظ اسم القالب من بيانات القالب أولاً.", "warning"); return; }
        if (sectionKey === "continuation") templateData.continuation[continuationPart] = headerData;
        else templateData[sectionProperty] = headerData;
        try {
          await teacherRepository.saveTemplate(templateData);
          showToast("تم حفظ القسم بنجاح.", "success");
        } catch (error) {
          console.error("Could not save the template section:", error);
          showToast("تعذر حفظ القسم.", "error");
        }
      });
      const returnToEditor = () => {
        window.removeEventListener("resize", handlePaperResize);
        renderTemplateEditor(templateData);
      };
      if (sectionKey !== "continuation") {
        attachPageBackListener(returnToEditor);
        app.querySelector("#start-header-back").addEventListener("click", returnToEditor);
      }
      if (sectionKey === "continuation") editorRoot.cleanup = () => window.removeEventListener("resize", handlePaperResize);
    }

    /* تفتح محرر القسم المطلوب من أقسام قالب الاختبار. */
    function openTemplateSection(section) {
      if (["start", "question", "continuation", "grades"].includes(section)) {
        renderTemplateSectionEditor(section);
      }
    }
  }

  /* يقيس بطاقات كل قسم ثم يوزع وحدات الأسئلة الكاملة على صفحات الورقة. */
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
    const imageCards = Object.values(sections).flatMap((section) => section.cards || []).filter((card) => card.type === "image" && card.contentImageDataUrl);
    await Promise.all(imageCards.map((card) => new Promise((resolve) => {
      const image = new Image();
      image.onload = () => {
        const widthMm = Math.min(card.layout.width || 60, usableWidthMm);
        card.previewImageHeightMm = card.layout.heightMode === "fixed"
          ? card.layout.height
          : (image.naturalWidth > 0 ? widthMm * image.naturalHeight / image.naturalWidth : 20);
        resolve();
      };
      image.onerror = resolve;
      image.src = card.contentImageDataUrl;
    })));
    if (!pages.isConnected) return;

    /* يرسم البطاقات بقياسات المحرر ويعيد الارتفاع الفعلي للمحتوى بالمليمتر. */
    function renderCards(section, cardsData) {
      const cards = cardsData.cards || [];
      cards.forEach((card, index) => {
        const element = document.createElement("div");
        element.className = "preview-header-card";
        element.style.position = card.position ? "absolute" : "relative";
        element.style.boxSizing = "border-box";
        element.style.flex = "0 0 auto";
        element.style.backgroundColor = colorWithOpacity(card.backgroundColor, card.backgroundOpacity);
        if (card.backgroundImageDataUrl) element.style.backgroundImage = 'url("' + card.backgroundImageDataUrl + '")';
        element.style.zIndex = String(index + 1);
        const cardLeftMm = card.position ? Math.max(0, Math.min(card.position.x, usableWidthMm - card.margin.left - card.margin.right)) : 0;
        if (card.position) {
          element.style.left = cardLeftMm + "mm";
          element.style.top = Math.max(0, Math.min(card.position.y, 420)) + "mm";
        }
        element.style.backgroundSize = "cover";
        element.style.backgroundPosition = "center";
        element.style.border = "none";
        element.style.borderRadius = [card.cornerRadii.topLeft, card.cornerRadii.topRight, card.cornerRadii.bottomRight, card.cornerRadii.bottomLeft].map((value) => value + "px").join(" ");
        element.style.padding = [card.padding.top,card.padding.right,card.padding.bottom,card.padding.left].map((value)=>value+"mm").join(" ");
        element.style.margin = [card.margin.top,card.margin.right,card.margin.bottom,card.margin.left].map((value)=>value+"mm").join(" ");
        const maxCardWidthMm = Math.max(1, usableWidthMm - cardLeftMm - card.margin.left - card.margin.right);
        element.style.maxWidth = maxCardWidthMm + "mm";
        element.style.width = card.layout.widthMode === "fixed" ? Math.min(card.layout.width, maxCardWidthMm) + "mm" : "fit-content";
        element.style.minWidth = card.layout.widthMode === "auto" ? Math.min(30, maxCardWidthMm) + "mm" : "0";
        element.style.height = card.layout.heightMode === "fixed" ? card.layout.height + "mm" : "auto";
        element.style.color = colorWithOpacity(card.typography.color, card.typography.colorOpacity);
        element.style.fontSize = card.typography.fontSize + "px";
        element.style.fontWeight = card.typography.fontWeight;
        element.style.fontFamily = card.typography.fontFamily;
        element.style.lineHeight = String(card.typography.lineHeight);
        element.style.letterSpacing = card.typography.letterSpacing + "px";
        element.style.direction = card.typography.direction;
        element.style.textAlign = card.typography.textAlign;
        element.style.wordSpacing = card.typography.wordSpacing;
        element.style.whiteSpace = "pre-wrap";
        element.style.overflowWrap = "anywhere";
        const rows = Math.max(1, Number(card.grid?.rows) || 1);
        const columns = Math.max(1, Number(card.grid?.columns) || 1);
        const edgeOn = (key) => Object.prototype.hasOwnProperty.call(card.border.edges || {}, key)
          ? Boolean(card.border.edges[key]) : card.border.enabled;
        const grid = document.createElement("div");
        grid.style.display = "grid";
        grid.style.boxSizing = "border-box";
        grid.style.gridTemplateColumns = "repeat(" + columns + ", minmax(0, 1fr))";
        grid.style.gridTemplateRows = "repeat(" + rows + ", minmax(18px, auto))";
        grid.style.width = "100%";
        grid.style.alignContent = card.alignment.distribution === "height" || card.alignment.distribution === "first-last" ? "space-between" : card.alignment.distribution === "content" ? "space-around" : "start";
        const addCellBorders = (cell, row, column) => {
          const sides = [["top", "h:" + row + ":" + column], ["right", "v:" + row + ":" + (column + 1)], ["bottom", "h:" + (row + 1) + ":" + column], ["left", "v:" + row + ":" + column]];
          sides.forEach(([side, key]) => {
            if (edgeOn(key) && card.border.width > 0) {
              cell.style["border" + side[0].toUpperCase() + side.slice(1)] =
                card.border.width + "px " + card.border.style + " " + colorWithOpacity(card.border.color, card.border.opacity);
            }
          });
        };
        if (card.type === "image") {
          const cell = document.createElement("div");
          cell.style.boxSizing = "border-box";
          cell.style.minWidth = "0";
          addCellBorders(cell, 0, 0);
          const image = document.createElement("img");
          image.src = card.contentImageDataUrl;
          image.alt = "";
          image.style.display = "block";
          image.style.width = "100%";
          image.style.maxWidth = "100%";
          image.style.height = card.layout.heightMode === "fixed" ? "100%" : "auto";
          image.style.objectFit = card.imageFit === "fill" ? "fill" : card.imageFit;
          image.style.opacity = String(card.imageOpacity / 100);
          cell.append(image);
          grid.append(cell);
        } else {
          const cellCount = rows * columns;
          const cellData = Array.isArray(card.cells) && card.cells.length ? card.cells : [{ text: card.text || "" }];
          for (let cellIndex = 0; cellIndex < cellCount; cellIndex += 1) {
            const row = Math.floor(cellIndex / columns);
            const column = cellIndex % columns;
            const cell = document.createElement("div");
            cell.style.position = "relative";
            cell.style.display = "flex";
            cell.style.flexDirection = "column";
            cell.style.boxSizing = "border-box";
            cell.style.minWidth = "0";
            cell.style.minHeight = "18px";
            addCellBorders(cell, row, column);
            if (cellIndex === 0 && card.numbering.active) {
              const marker = document.createElement("span");
              const markers = { disc: "●", square: "■", circle: "○", "empty-square": "□" };
              marker.textContent = markers[card.numbering.type] || (card.numbering.type === "letters" ? String.fromCharCode(65 + ((card.numbering.value - 1) % 26)) + "." : String(card.numbering.value) + ".");
              marker.style.display = "inline-block";
              marker.style.marginInlineEnd = "5px";
              cell.append(marker);
            }
            const content = document.createElement("div");
            content.style.boxSizing = "border-box";
            content.style.minWidth = "0";
            content.style.minHeight = "18px";
            content.style.padding = "2px";
            content.style.textAlign = card.alignment.horizontal;
            content.textContent = cellData[cellIndex]?.text || "";
            cell.append(content);
            grid.append(cell);
          }
        }
        element.append(grid);
        section.append(element);
      });
      const bottomMm = [...section.children].reduce((bottom, item) => {
        const marginBottom = Number.parseFloat(getComputedStyle(item).marginBottom) || 0;
        return Math.max(bottom, (item.offsetTop + item.offsetHeight) * 25.4 / 96 + marginBottom);
      }, 0);
      const minHeight = Number.parseFloat(section.style.minHeight) || 0;
      section.style.height = Math.max(minHeight, bottomMm) + "mm";
      return Math.max(minHeight, bottomMm);
    }

    /* يقيس البطاقة منفردة حتى يمكن نقل السؤال كوحدة دون قصه بين صفحتين. */
    function measureCard(card) {
      const host = document.createElement("section");
      host.style.cssText = "position:fixed;left:-10000px;top:0;width:" + usableWidthMm + "mm;display:flex;align-items:flex-start;align-content:flex-start;flex-wrap:wrap;visibility:hidden;";
      const measuredCard = { ...card, position: card.position ? { ...card.position, y: 0 } : null };
      host.style.position = "fixed";
      document.body.append(host);
      const height = renderCards(host, { cards: [measuredCard] });
      host.remove();
      return Math.max(1, height);
    }

    /* يجمع البطاقات المتداخلة رأسياً في وحدة واحدة ويحافظ على مواضعها النسبية. */
    function createQuestionBlocks() {
      const cards = sections.questions.cards || [];
      if (!cards.length) return [{ cards: [], height: 30, minHeight: 30, index: 0 }];
      const entries = cards.map((card, index) => ({
        card, index,
        top: card.position ? card.position.y : null,
        height: measureCard(card)
      }));
      const positioned = entries.filter((entry) => entry.top !== null).sort((a, b) => a.top - b.top || a.index - b.index);
      const groups = [];
      positioned.forEach((entry) => {
        const last = groups[groups.length - 1];
        const bottom = entry.top + entry.height;
        if (last && entry.top < last.bottom) {
          last.entries.push(entry);
          last.bottom = Math.max(last.bottom, bottom);
        } else {
          groups.push({ top: entry.top, bottom, entries: [entry], index: entry.index });
        }
      });
      const blocks = groups.map((group) => {
        const groupedCards = group.entries.map(({ card }) => ({
          ...card,
          position: { ...card.position, y: Math.max(0, card.position.y - group.top) }
        }));
        return { cards: groupedCards, height: Math.max(0, group.bottom - group.top), index: group.index };
      });
      entries.filter((entry) => entry.top === null).forEach((entry) => {
        blocks.push({ cards: [entry.card], height: entry.height, index: entry.index });
      });
      blocks.sort((a, b) => a.index - b.index);
      if (blocks.length) { blocks[0].height = Math.max(30, blocks[0].height); blocks[0].minHeight = 30; }
      return blocks;
    }

    /* ينشئ قسماً بقياسه الحقيقي مع مساحة الهامش المحددة في المحرر. */
    function makeSection(name, cardsData, minHeight = 10, edgeMargin = 0, alignBottom = false) {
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
      section.style.display = "flex";
      section.style.alignItems = "flex-start";
      section.style.alignContent = "flex-start";
      section.style.flexWrap = "wrap";
      if (edgeMargin) section.style[ name === "start" || name === "continuation-second" ? "marginTop" : "marginBottom" ] = edgeMargin + "mm";
      if (alignBottom) {
        section.style.display = "flex";
        section.style.flexDirection = "column";
        section.style.justifyContent = "flex-end";
      }
      return section;
    }

    /* يبني ورقة كاملة ويثبت الترويسات في الحواف المطلوبة. */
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
        renderCards(startSection, sections.start);
      } else {
        const continuationTop = makeSection("continuation-second", sections.continuationSecond, 10, margins.top);
        sheet.append(continuationTop);
        renderCards(continuationTop, sections.continuationSecond);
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
        questionSection.style.display = "flex";
        questionSection.style.alignItems = "flex-start";
        questionSection.style.alignContent = "flex-start";
        questionSection.style.flexWrap = "wrap";
        questionSection.style.overflow = "visible";
        sheet.append(questionSection);
        renderCards(questionSection, { cards: block.cards });
      });
      const bottomSpacer = document.createElement("div");
      bottomSpacer.style.flex = "1 1 auto";
      bottomSpacer.style.minHeight = "0";
      sheet.append(bottomSpacer);
      if (pageNumber === pageCount) {
        const endSection = makeSection("end", sections.end, 10, margins.bottom, true);
        sheet.append(endSection);
        renderCards(endSection, sections.end);
      } else {
        const continuationBottom = makeSection("continuation-first", sections.continuationFirst, 10, margins.bottom, true);
        sheet.append(continuationBottom);
        renderCards(continuationBottom, sections.continuationFirst);
      }
    }

    /* يوزع وحدات الأسئلة دون تقسيمها، ويكرر ترويسة التكملة في كل حد بين صفحتين. */
    function paginateQuestions(blocks) {
      const startHeight = measureCardSection(sections.start, 10);
      const endHeight = measureCardSection(sections.end, 10);
      const continuationBottomHeight = measureCardSection(sections.continuationFirst, 10);
      const continuationTopHeight = measureCardSection(sections.continuationSecond, 10);
      const pageBodyHeight = paper.height - margins.top - margins.bottom;
      const totalQuestionsHeight = blocks.reduce((sum, block) => sum + block.height, 0);
      const singlePageCapacity = pageBodyHeight - startHeight - endHeight;
      const firstPageCapacity = pageBodyHeight - startHeight - continuationBottomHeight;
      const middlePageCapacity = pageBodyHeight - continuationTopHeight - continuationBottomHeight;
      const lastPageCapacity = pageBodyHeight - continuationTopHeight - endHeight;
      if (blocks.some((block) => block.height > Math.max(firstPageCapacity, middlePageCapacity, lastPageCapacity))) {
        return null;
      }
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

    /* يقيس ارتفاع الترويسة بعد تطبيق عرض الورقة نفسه المستخدم في المعاينة. */
    function measureCardSection(cardsData, minHeight) {
      const host = document.createElement("section");
      host.style.cssText = "position:fixed;left:-10000px;top:0;width:" + usableWidthMm + "mm;display:flex;align-items:flex-start;align-content:flex-start;flex-wrap:wrap;visibility:hidden;min-height:" + minHeight + "mm;";
      document.body.append(host);
      const height = renderCards(host, cardsData);
      host.remove();
      return height;
    }

    const blocks = createQuestionBlocks();
    const pageGroups = paginateQuestions(blocks);
    if (!pageGroups) {
      showToast("ارتفاع أحد الأسئلة يتجاوز المساحة المتاحة في الورقة.", "error");
    } else {
      pageGroups.forEach((group, index) => createPage(index + 1, pageGroups.length, group));
    }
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
