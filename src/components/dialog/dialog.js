const TYPES = ["danger", "info", "success", "warning"];
let activeClose = null;

/* ينشئ نافذة تأكيد موحدة بتصميم Stock ويحافظ على قيم إجراءات Quiz. */
export function showDialog(options) {
  const root = document.getElementById("dialog-root");
  if (!root) return Promise.resolve("close");

  root.replaceChildren();
  root.hidden = false;

  const type = TYPES.includes(options.type) ? options.type : "info";
  const dialog = document.createElement("dialog");
  dialog.className = "stock-message-dialog";
  dialog.dataset.type = type;
  dialog.dir = "rtl";
  dialog.setAttribute("aria-labelledby", "message-dialog-title");

  const panel = document.createElement("section");
  panel.className = "stock-message-panel";

  const content = document.createElement("div");
  content.className = "stock-message-content";

  const icon = document.createElement("div");
  icon.className = "stock-message-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = type === "danger" ? "×" : type === "success" ? "✓" : type === "info" ? "i" : "!";

  const heading = document.createElement("h2");
  heading.id = "message-dialog-title";
  heading.className = "stock-message-title";
  heading.textContent = String(options.title || (
    type === "danger" ? "تعذر إكمال العملية" :
    type === "success" ? "تمت العملية" :
    type === "info" ? "معلومات" : "تأكيد مطلوب"
  ));

  const message = document.createElement("p");
  message.className = "stock-message-text";
  message.textContent = String(options.message || "");

  content.append(icon, heading, message);

  if (options.details) {
    const details = document.createElement("p");
    details.className = "stock-message-details";
    details.textContent = String(options.details);
    content.append(details);
  }

  if (options.progress !== undefined) {
    const progressWrap = document.createElement("div");
    progressWrap.className = "stock-message-progress";
    progressWrap.setAttribute("role", "group");
    progressWrap.setAttribute("aria-label", "تقدم التنزيل");

    const track = document.createElement("div");
    track.className = "stock-message-progress-track";
    const bar = document.createElement("div");
    bar.className = "stock-message-progress-bar";
    track.append(bar);

    const progressText = document.createElement("span");
    progressText.className = "stock-message-progress-text";
    progressWrap.append(track, progressText);
    content.append(progressWrap);
    updateDialogProgress(options.progress);
  }

  const actions = document.createElement("div");
  actions.className = "stock-message-actions";

  let resolveResult;
  let settled = false;
  const result = new Promise((resolve) => {
    resolveResult = resolve;
  });

  const close = (value) => {
    if (settled) return;
    settled = true;
    if (dialog.open) dialog.close();
    dialog.remove();
    root.hidden = true;
    if (activeClose === close) activeClose = null;
    resolveResult(value);
  };
  activeClose = close;

  for (const [index, action] of (options.actions || [{ label: "إغلاق", value: "close" }]).entries()) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = index === 0 ? "stock-message-primary" : "stock-message-secondary";
    const actionType = TYPES.includes(action.type) ? action.type : type;
    button.dataset.type = actionType;
    button.textContent = String(action.label || "إغلاق");
    button.addEventListener("click", () => close(action.value));
    actions.append(button);
  }

  panel.append(content, actions);
  dialog.append(panel);
  root.append(dialog);

  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close("close");
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) close("close");
  });

  dialog.showModal();
  return result;
}

/* يحدث شريط التقدم داخل النافذة المفتوحة دون تعطيل مهمة التنزيل. */
export function updateDialogProgress(percent, text = "") {
  const root = document.getElementById("dialog-root");
  const bar = root?.querySelector(".stock-message-progress-bar");
  const label = root?.querySelector(".stock-message-progress-text");
  if (!bar || !label) return;
  const value = Math.max(0, Math.min(100, Number(percent) || 0));
  bar.style.width = value + "%";
  label.textContent = text || Math.round(value) + "%";
}

/* يغلق النافذة الحالية مع إبقاء مهمة التنزيل مستقلة عن واجهتها. */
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
