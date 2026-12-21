import { connectionService } from "../services/connectionService.js";
import { userService } from "../services/userService.js";
import { hasCompleteLocalIdentity } from "../features/users/identity.js";
import { getConnectionDisplayName } from "../models/connectionDisplay.js";
import { app, avatar, button, el, form, header, input, personCard, report } from "./ui.js";
import { notificationState, enableNotifications, disableNotifications } from "../services/notifications.js";
import { onDataUpdate } from "../services/pocketbase.js";

export async function profile({ user, go, signal, signOut, setNavigationGuard }) {
  const complete = hasCompleteLocalIdentity(user);
  let savedName = user.displayName;
  const name = input("Display name", savedName);
  name.required = true;
  name.maxLength = 80;
  name.autocomplete = "name";
  const isDirty = () => name.value.trim() !== savedName.trim();

  function saveChanges() {
    if (isDirty()) {
      const previous = savedName;
      const submitted = name.value;
      savedName = submitted.trim();
      userService.updateProfile({ displayName: submitted })
        .then((updated) => { if (savedName === submitted.trim()) savedName = updated.displayName; })
        .catch(() => {
          if (savedName === submitted.trim()) savedName = previous;
          console.warn("Could not save display name.");
        });
    }
    return true;
  }
  saveChanges.hasChanges = isDirty;
  setNavigationGuard(saveChanges);
  name.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); name.blur(); } });

  const toggle = document.createElement("input");
  toggle.type = "checkbox";
  toggle.className = "settings-toggle";
  toggle.setAttribute("role", "switch");
  toggle.setAttribute("aria-label", "Notifications");
  toggle.disabled = true;
  const notificationHint = el("small", "", "Notifications are unavailable. Try again later.");
  const notificationRow = el("div", "settings-row", el("div", "grow", el("strong", "", "Notifications"), notificationHint), toggle);
  const actions = el("div", "settings-actions",
    button("My Network", () => go("/network"), "account-multiple", "item settings-action"),
    button("Abandoned Huddles", () => go("/abandoned-huddles"), "history", "item settings-action"),
    button("Sign out", async () => { if (await saveChanges()) await signOut(); }, "logout", "item settings-action"),
  );
  try {
    let state = await notificationState();
    if (signal.aborted) return;
    if (!state.supported) notificationHint.textContent = "Unavailable on this device.";
    else {
      toggle.checked = Boolean(state.subscription);
      toggle.disabled = false;
      notificationHint.textContent = "Huddle names and authors may appear on your lock screen.";
      toggle.onchange = async () => {
        const enabled = toggle.checked;
        let changed = false;
        toggle.disabled = true;
        try {
          if (enabled) await enableNotifications(state);
          else await disableNotifications();
          changed = true;
          state = await notificationState();
          toggle.checked = Boolean(state.subscription);
        } catch (err) {
          toggle.checked = changed ? enabled : !enabled;
          if (changed) {
            state = null;
            notificationHint.textContent = "Notifications are unavailable. Try again later.";
          }
          report(err);
        } finally { toggle.disabled = !state; }
      };
    }
  } catch { /* Show unavailable without changing the rendered settings row later. */ }
  if (signal.aborted) return;
  app.replaceChildren(
    header("Settings", complete ? () => go("/") : null),
    el("section", "settings",
      el("label", "settings-field", el("strong", "", "Display name"), name),
      el("div", "settings-row", el("div", "grow", el("strong", "", "Phone number"), el("small", "", user.phoneNumber))),
      notificationRow,
      actions,
    ),
  );
  function updateName(current) {
    if (signal.aborted || document.activeElement === name || isDirty()) return;
    savedName = current.displayName;
    name.value = savedName;
  }
  const stopCache = onDataUpdate((action) => {
    if (action === "profile") userService.getUser().then(updateName).catch(report);
  });
  signal.addEventListener("abort", stopCache, { once: true });
  userService.getUser().then(updateName).catch(report);
  if (!complete) name.focus();
}

export async function network({ go, signal, refresh }) {
  const connections = await connectionService.listConnections();
  if (signal.aborted) return;
  const identifier = input("Phone number", "", "tel");
  identifier.required = true;
  identifier.inputMode = "numeric";
  identifier.pattern = "[0-9]+";
  const add = form("Add member", async () => {
    await connectionService.addConnection(identifier.value);
    if (!signal.aborted) refresh();
  }, identifier);
  const list = el("div", "");
  function draw(people) {
    list.replaceChildren();
    for (const person of people) {
      const row = button(getConnectionDisplayName(person), () => personCard(person, go), null, "item");
      row.prepend(avatar(person));
      list.append(row);
    }
  }
  draw(connections);
  app.replaceChildren(header("My Network", () => go("/profile")), add, list);
  const stopCache = onDataUpdate((action) => {
    if (action === "contacts") connectionService.listConnections().then((people) => {
      if (!signal.aborted) draw(people);
    }).catch(report);
  });
  signal.addEventListener("abort", stopCache, { once: true });
  connectionService.listConnections().then((people) => {
    if (!signal.aborted) draw(people);
  }).catch(report);
}
