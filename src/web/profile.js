import { connectionService } from "../services/connectionService.js";
import { userService } from "../services/userService.js";
import { hasCompleteLocalIdentity } from "../features/users/identity.js";
import { getConnectionDisplayName, networkMatchesSearch } from "../models/connectionDisplay.js";
import { app, avatar, button, confirmDiscardChanges, el, form, header, input, personCard, report, showDialog, tool } from "./ui.js";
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
    if (!isDirty()) return Promise.resolve();
    if (!name.value.trim()) return Promise.reject(Error("Enter a display name."));
    return userService.updateProfile({ displayName: name.value }).then((updated) => {
      savedName = updated.displayName;
      name.value = savedName;
      updateSave();
      if (!complete && !signal.aborted) return go("/", true);
    });
  }
  const guard = () => isDirty() ? confirmDiscardChanges() : Promise.resolve(true);
  guard.hasChanges = isDirty;
  setNavigationGuard(guard);
  const save = tool("Save settings", "content-save", saveChanges);
  function updateSave() { save.style.display = isDirty() ? "" : "none"; }
  name.addEventListener("input", updateSave);
  updateSave();
  name.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); name.blur(); } });

  const toggle = document.createElement("input");
  toggle.type = "checkbox";
  toggle.className = "settings-toggle";
  toggle.setAttribute("role", "switch");
  toggle.setAttribute("aria-label", "Notifications");
  toggle.disabled = true;
  const notificationHint = el("small", "", "Notifications are unavailable. Try again later.");
  const notificationRow = el("div", "settings-row", el("div", "grow", el("strong", "", "Notifications"), notificationHint), toggle);
  function confirmSignOut() {
    let dialog;
    dialog = showDialog(
      "Sign out?",
      el("p", "", "You'll need to sign in again to access your huddles on this device."),
      el("div", "row settings-dialog-actions",
        button("Cancel", () => dialog.close()),
        button("Sign out", async () => {
          dialog.close();
          if (!(await guard())) return;
          await signOut();
        }, null, "primary"),
      ),
    );
  }
  const actions = el("div", "settings-actions",
    button("My Network", () => go("/network"), "account-multiple", "item settings-action"),
    button("Abandoned Huddles", () => go("/abandoned-huddles"), "history", "item settings-action"),
    button("Sign out", confirmSignOut, "logout", "item settings-action settings-signout"),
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
    header("Settings", complete ? () => go("/") : null, save),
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
    updateSave();
  }
  const stopCache = onDataUpdate((action) => {
    if (action === "profile") userService.getUser().then(updateName).catch(report);
  });
  signal.addEventListener("abort", stopCache, { once: true });
  userService.getUser().then(updateName).catch(report);
  if (!complete) name.focus();
}

export async function network({ go, signal }) {
  let connections = await connectionService.listConnections();
  if (signal.aborted) return;
  const search = input("Search name or number", "", "search");
  const list = el("div", "list");
  function draw(people) {
    connections = people;
    list.replaceChildren();
    const matching = people.filter((person) => networkMatchesSearch(person, search.value));
    if (!matching.length) list.append(el("p", "center", people.length ? "No matching members" : "No members yet"));
    for (const person of matching) {
      const row = button(getConnectionDisplayName(person), () => personCard(person, go), null, "item");
      row.prepend(avatar(person));
      list.append(row);
    }
  }
  search.oninput = () => draw(connections);
  function showAddMember() {
    const identifier = input("Phone number", "", "tel");
    identifier.required = true;
    identifier.inputMode = "numeric";
    identifier.pattern = "[0-9]+";
    const error = el("p", "danger");
    error.setAttribute("role", "alert");
    let dialog;
    const add = form("Add member", async () => {
      error.textContent = "";
      try { await connectionService.addConnection(identifier.value); }
      catch (err) { error.textContent = err.message || "Could not add member."; return; }
      if (signal.aborted) return;
      dialog.close();
      const people = await connectionService.listConnections();
      if (!signal.aborted) draw(people);
    }, el("label", "", "Phone number", identifier), error);
    dialog = showDialog("Add member", add);
    identifier.focus();
  }
  const add = button("Add member", showAddMember, "account-plus", "primary fab");
  draw(connections);
  app.replaceChildren(header("My Network", () => go("/profile")), search, list, add);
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
