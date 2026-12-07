const TYPES = ["danger", "info", "success", "warning"];
let activeClose = null;

/* ينشئ نافذة موحدة قابلة للتمدد ويعيد الإجراء الذي اختاره المستخدم. */
export function showDialog(options) {
  const root = document.getElementById("dialog-root");
  if (!root) return Promise.resolve("close");
  root.replaceChildren();
  root.hidden = false;

  const overlay = document.createElement("div");
  overlay.className = "dialog-overlay";
  const dialog = document.createElement("section");
  dialog.className = "message-dialog";
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-labelledby", "message-dialog-title");

  const heading = document.createElement("h2");
  heading.id = "message-dialog-title";
  heading.className = "message-dialog-title";
  heading.textContent = String(options.title || "Quiz");

  const message = document.createElement("div");
  message.className = "message-dialog-content";
  message.textContent = String(options.message || "");

  const details = document.createElement("div");
  details.className = "message-dialog-details";
  details.textContent = String(options.details || "");

  const progressWrap = document.createElement("div");
  progressWrap.className = "message-dialog-progress";
  const track = document.createElement("div");
  track.className = "message-dialog-progress-track";
  const bar = document.createElement("div");
  bar.className = "message-dialog-progress-bar";
  track.append(bar);
  const progressText = document.createElement("span");
  progressText.className = "message-dialog-progress-text";
  progressWrap.append(track, progressText);

  const actions = document.createElement("div");
  actions.className = "message-dialog-actions";
  let resolveResult;
  let settled = false;
  const result = new Promise((resolve) => { resolveResult = resolve; });
  const close = (value) => {
    if (settled) return;
    settled = true;
    root.replaceChildren();
    root.hidden = true;
    if (activeClose === close) activeClose = null;
    resolveResult(value);
  };
  activeClose = close;

  for (const action of options.actions || [{ label: "إغلاق", value: "close" }]) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "message-dialog-button";
    const kind = TYPES.includes(action.type) ? action.type : (TYPES.includes(options.type) ? options.type : "info");
    button.dataset.type = kind;
    button.textContent = action.label;
    button.addEventListener("click", () => close(action.value));
    actions.append(button);
  }

  dialog.append(heading, message);
  if (options.details) dialog.append(details);
  if (options.progress !== undefined) {
    dialog.append(progressWrap);
    updateDialogProgress(options.progress);
  }
  dialog.append(actions);
  overlay.append(dialog);
  root.append(overlay);
  return result;
}

/* يحدث شريط التقدم الحالي دون إعادة إنشاء النافذة أو إيقاف التنزيل. */
export function updateDialogProgress(percent, text = "") {
  const root = document.getElementById("dialog-root");
  const bar = root?.querySelector(".message-dialog-progress-bar");
  const label = root?.querySelector(".message-dialog-progress-text");
  if (!bar || !label) return;
  const value = Math.max(0, Math.min(100, Number(percent) || 0));
  bar.style.width = value + "%";
  label.textContent = text || Math.round(value) + "%";
}

/* يخفي النافذة الحالية دون التأثير على مهمة التنزيل النشطة. */
export function closeDialog() {
  if (activeClose) {
    activeClose("close");
    return;
  }
  const root = document.getElementById("dialog-root");
  if (root) {
    root.replaceChildren();
    root.hidden = true;
  }
}
