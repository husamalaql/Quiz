const ICONS = {
  success: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>',
  error: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m15 9-6 6m0-6 6 6"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/></svg>',
  warning: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.3 3.9 2.6 17.2A2 2 0 0 0 4.3 20h15.4a2 2 0 0 0 1.7-2.8L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4m0 3h.01"/></svg>'
};

/* يعرض إشعاراً موحداً بلون يناسب نوع العملية ويزيله تلقائياً بعد خمس ثوانٍ. */
export function showToast(message, type = "info", { shake = false } = {}) {
  const root = document.getElementById("toast-root");
  if (!root) return;

  const safeType = Object.hasOwn(ICONS, type) ? type : "info";
  root.replaceChildren();

  const toast = document.createElement("div");
  toast.className = shake ? "toast toast-shake" : "toast";
  toast.dataset.type = safeType;
  toast.setAttribute("role", safeType === "error" ? "alert" : "status");

  const icon = document.createElement("span");
  icon.className = "toast-icon";
  icon.innerHTML = ICONS[safeType];

  const text = document.createElement("span");
  text.className = "toast-message";
  text.textContent = String(message);

  const progress = document.createElement("span");
  progress.className = "toast-progress";
  progress.setAttribute("aria-hidden", "true");
  toast.append(icon, text, progress);
  root.append(toast);

  // يتتبع السحب الأفقي لإغلاق الإشعار دون تعطيل التمرير العمودي.
  let startX = 0;
  let startY = 0;
  let activePointerId = null;

  toast.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;

    activePointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    toast.setPointerCapture(event.pointerId);
  });

  toast.addEventListener("pointermove", (event) => {
    if (event.pointerId !== activePointerId) return;

    const deltaX = event.clientX - startX;
    const deltaY = event.clientY - startY;

    if (Math.abs(deltaX) <= Math.abs(deltaY) || Math.abs(deltaX) < 8) return;

    toast.style.transition = "none";
    toast.style.transform = `translateX(${deltaX}px)`;
    toast.style.opacity = String(Math.max(0.35, 1 - Math.abs(deltaX) / toast.offsetWidth));
  });

  const finishSwipe = (event, cancelled = false) => {
    if (event.pointerId !== activePointerId) return;

    const deltaX = event.clientX - startX;
    const threshold = Math.max(72, toast.offsetWidth * 0.22);
    activePointerId = null;

    if (!cancelled && Math.abs(deltaX) >= threshold) {
      toast.style.transition = "transform 180ms ease, opacity 180ms ease";
      toast.style.transform = `translateX(${deltaX > 0 ? "110%" : "-110%"})`;
      toast.style.opacity = "0";
      window.clearTimeout(dismissalTimer);
      window.setTimeout(() => toast.remove(), 180);
      return;
    }

    toast.style.transition = "transform 180ms ease, opacity 180ms ease";
    toast.style.transform = "";
    toast.style.opacity = "";
  };

  toast.addEventListener("pointerup", (event) => finishSwipe(event));
  toast.addEventListener("pointercancel", (event) => finishSwipe(event, true));

  const dismissalTimer = window.setTimeout(() => {
    if (toast.isConnected) toast.remove();
  }, 5000);
}