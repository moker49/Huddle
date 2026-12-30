import { notificationState, enableNotifications } from "../services/notifications.js";
import { button, el, report, showDialog } from "./ui.js";

import { nativePush } from "./native.js";

export function isInstalledApp() {
  return window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
}

export async function promptForNotifications(accountId, isCurrent) {
  if (!nativePush && (!isInstalledApp() || !("Notification" in window) || Notification.permission === "denied")) return;
  const key = `huddle-notification-prompt-v2:${accountId}`;
  try { if (localStorage.getItem(key)) return; } catch { /* Continue without persistence. */ }
  let state;
  try { state = await notificationState(); } catch { return; }
  if (!isCurrent() || !state.supported || state.subscription) return;
  const dialog = showDialog(
    "Enable notifications?",
    el("p", "", "Get notified about new messages, even when Huddle is closed."),
    el("div", "dialog-actions",
      button("Not now", () => dialog.close()),
      button("Enable", async () => {
        dialog.close();
        try {
          await enableNotifications(state);
        } catch (err) {
          report(nativePush ? err : Error(window.Notification?.permission === "denied"
            ? "Notifications are blocked in your device settings."
            : "Couldn't enable notifications. Try again in Notifications."));
        }
      }),
    ),
  );
  dialog.addEventListener("close", () => {
    try { localStorage.setItem(key, "dismissed"); } catch { /* Storage is optional. */ }
  }, { once: true });
}
