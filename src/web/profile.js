import { connectionService } from "../services/connectionService.js";
import { userService } from "../services/userService.js";
import { hasCompleteLocalIdentity } from "../features/users/identity.js";
import { getConnectionDisplayName } from "../models/connectionDisplay.js";
import { app, avatar, button, el, form, header, input, personCard, report, showDialog } from "./ui.js";
import { notificationState, enableNotifications, disableNotifications } from "../services/notifications.js";

export async function profile({ user, go, signal, signOut, setNavigationGuard }) {
  const complete = hasCompleteLocalIdentity(user);
  let savedName = user.displayName;
  let pending;
  const name = input("Display name", savedName);
  name.required = true;
  name.maxLength = 80;
  name.autocomplete = "name";
  const isDirty = () => name.value.trim() !== savedName.trim();

  function confirmChanges() {
    if (!isDirty()) return Promise.resolve(true);
    if (pending) return pending;
    pending = new Promise((resolve) => {
      queueMicrotask(() => {
        if (signal.aborted) return resolve(false);
        let settled = false;
        const error = el("p", "danger");
        error.setAttribute("role", "alert");
        const dialog = showDialog(
          "Save profile",
          el("p", "", "Save your display name changes?"),
          error,
          el("div", "row settings-dialog-actions",
            button("Discard", () => { name.value = savedName; finish(true); }),
            button("Cancel", () => finish(false)),
            button("Save", async () => {
              if (!name.value.trim()) { error.textContent = "Enter a display name."; return; }
              try {
                const updated = await userService.updateProfile({ displayName: name.value });
                savedName = updated.displayName;
                name.value = savedName;
                finish(true);
              } catch (err) { error.textContent = err.message || "Could not save your profile."; }
            }, null, "primary"),
          ),
        );
        function finish(result) { settled = true; dialog.close(); resolve(result); }
        dialog.addEventListener("close", () => { if (!settled) resolve(false); }, { once: true });
        signal.addEventListener("abort", () => { if (dialog.open) dialog.close(); }, { once: true });
      });
    }).finally(() => { pending = undefined; });
    return pending;
  }
  confirmChanges.hasChanges = isDirty;
  setNavigationGuard(confirmChanges);
  name.addEventListener("blur", () => { if (isDirty()) confirmChanges(); });
  name.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); name.blur(); } });

  const toggle = document.createElement("input");
  toggle.type = "checkbox";
  toggle.className = "settings-toggle";
  toggle.setAttribute("role", "switch");
  toggle.setAttribute("aria-label", "Notifications");
  toggle.disabled = true;
  const notificationHint = el("small", "", "Checking availability…");
  const notificationRow = el("div", "settings-row", el("div", "grow", el("strong", "", "Notifications"), notificationHint), toggle);
  const actions = el("div", "settings-actions",
    button("My Network", () => go("/network"), "account-multiple", "item settings-action"),
    button("Abandoned Huddles", () => go("/abandoned-huddles"), "history", "item settings-action"),
    button("Sign out", async () => { if (await confirmChanges()) await signOut(); }, "logout", "item settings-action"),
  );
  app.replaceChildren(
    header("Settings", complete ? () => go("/") : null),
    el("section", "settings",
      el("label", "settings-field", el("strong", "", "Display name"), name),
      el("div", "settings-row", el("div", "grow", el("strong", "", "Phone number"), el("small", "", user.phoneNumber))),
      notificationRow,
      actions,
    ),
  );
  if (!complete) name.focus();
  try {
    let state = await notificationState();
    if (signal.aborted) return;
    if (!state.supported) { notificationHint.textContent = "Unavailable on this device."; return; }
    toggle.checked = Boolean(state.subscription);
    toggle.disabled = false;
    notificationHint.textContent = "Huddle names and authors may appear on your lock screen.";
    toggle.onchange = async () => {
      const enabled = toggle.checked;
      toggle.disabled = true;
      try {
        if (enabled) await enableNotifications(state);
        else await disableNotifications();
        state = await notificationState();
        toggle.checked = Boolean(state.subscription);
      } catch (err) {
        toggle.checked = !enabled;
        report(err);
      } finally { toggle.disabled = false; }
    };
  } catch {
    if (!signal.aborted) notificationHint.textContent = "Notifications are unavailable. Try again later.";
  }
}

export async function network({ go, signal, refresh }) {
  const identifier = input("Phone number", "", "tel");
  identifier.required = true;
  identifier.inputMode = "numeric";
  identifier.pattern = "[0-9]+";
  const add = form("Add member", async () => {
    await connectionService.addConnection(identifier.value);
    if (!signal.aborted) refresh();
  }, identifier);
  app.replaceChildren(header("My Network", () => go("/profile")), add);
  const connections = await connectionService.listConnections();
  if (signal.aborted) return;
  for (const person of connections) {
    const row = button(getConnectionDisplayName(person), () => personCard(person, go), null, "item");
    row.prepend(avatar(person));
    app.append(row);
  }
}
