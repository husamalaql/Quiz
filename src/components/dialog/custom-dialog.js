/* ينشئ نافذة مخصصة بنفس بنية وتصميم نافذة الرسائل الموحدة. */
export function showCustomDialog({ title, message = "", body, type = "info", actions = [] }) {
  const root = document.getElementById("dialog-root");
  if (!root) return Promise.resolve("close");

  root.replaceChildren();
  root.hidden = false;

  const dialog = document.createElement("dialog");
  dialog.className = "stock-message-dialog";
  dialog.dataset.type = type;
  dialog.dir = "rtl";
  dialog.setAttribute("aria-labelledby", "custom-dialog-title");

  const panel = document.createElement("section");
  panel.className = "stock-message-panel";
  const content = document.createElement("div");
  content.className = "stock-message-content";

  const icon = document.createElement("div");
  icon.className = "stock-message-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = type === "danger" ? "×" : type === "success" ? "✓" : type === "warning" ? "!" : "i";

  const heading = document.createElement("h2");
  heading.id = "custom-dialog-title";
  heading.className = "stock-message-title";
  heading.textContent = String(title);

  content.append(icon, heading);
  if (message) {
    const description = document.createElement("p");
    description.className = "stock-message-text";
    description.textContent = String(message);
    content.append(description);
  }
  if (body) content.append(body);

  const actionsElement = document.createElement("div");
  actionsElement.className = "stock-message-actions";

  // ينقل حاوية الإشعارات إلى طبقة النافذة لتظهر فوق التمويه، ثم يعيدها إلى موضعها بعد الإغلاق.
  const toastRoot = document.getElementById("toast-root");
  const toastPlaceholder = toastRoot ? document.createComment("toast-root-placeholder") : null;
  if (toastRoot) {
    toastRoot.before(toastPlaceholder);
    dialog.append(toastRoot);
  }

  let resolveResult;
  let settled = false;
  const result = new Promise((resolve) => { resolveResult = resolve; });

  const close = (value) => {
    if (settled) return;
    settled = true;
    if (dialog.open) dialog.close();
    if (toastRoot) {
      if (toastPlaceholder?.parentNode) {
        toastPlaceholder.replaceWith(toastRoot);
      } else if (dialog.contains(toastRoot)) {
        document.body.append(toastRoot);
      }
    }
    dialog.remove();
    root.hidden = true;
    resolveResult(value);
  };

  for (const [index, action] of actions.entries()) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = index === 0 ? "stock-message-primary" : "stock-message-secondary";
    button.dataset.type = action.type || type;
    button.textContent = String(action.label);
    button.addEventListener("click", async () => {
      if (action.onClick) {
        button.disabled = true;
        try {
          const shouldClose = await action.onClick();
          if (shouldClose === false) {
            button.disabled = false;
            return;
          }
        } catch (error) {
          button.disabled = false;
          throw error;
        }
      }
      close(action.value);
    });
    actionsElement.append(button);
  }

  panel.append(content, actionsElement);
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
