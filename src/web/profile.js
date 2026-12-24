import { connectionService } from "../services/connectionService.js";
import { userService } from "../services/userService.js";
import { hasCompleteLocalIdentity } from "../features/users/identity.js";
import { getConnectionDisplayName, networkMatchesSearch } from "../models/connectionDisplay.js";
import { app, avatar, button, clearable, confirmDiscardChanges, el, form, header, input, personCard, report, showDialog, tool } from "./ui.js";
import { cachedNotificationState, notificationState, enableNotifications, disableNotifications, getNotificationPreferences, setNotificationPreferences } from "../services/notifications.js";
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
  const save = button("Save", saveChanges);
  function updateSave() { save.style.display = isDirty() ? "" : "none"; }
  name.addEventListener("input", updateSave);
  updateSave();
  name.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); name.blur(); } });

  function switchRow(label, hint) {
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.className = "settings-toggle";
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-label", label);
    toggle.disabled = true;
    const description = el("small", "", hint);
    return { toggle, description, row: el("div", "settings-row", el("div", "grow", el("strong", "", label), description), toggle) };
  }
  const activeSwitch = switchRow("Active huddles", "Default for active huddles.");
  const archivedSwitch = switchRow("Archived huddles", "Default for archived huddles.");
  const deviceSwitch = switchRow("This device", "Receive notifications on this device.");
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
  function applyPreferences(preferences) {
    if (signal.aborted) return;
    for (const [key, control] of [["active", activeSwitch], ["archived", archivedSwitch]]) {
      if (control.toggle.onchange && control.toggle.disabled) continue;
      control.toggle.checked = preferences[key];
      control.toggle.disabled = false;
      control.toggle.onchange = async () => {
        const enabled = control.toggle.checked;
        control.toggle.disabled = true;
        try { await setNotificationPreferences({ [key]: enabled }); }
        catch (err) { control.toggle.checked = !enabled; report(err); }
        finally { control.toggle.disabled = false; }
      };
    }
  }
  function refreshPreferences() {
    getNotificationPreferences().then(applyPreferences).catch(error => {
      if (!signal.aborted) report(error);
    });
  }
  refreshPreferences();
  function updateDevice(current) {
    deviceSwitch.toggle.checked = Boolean(current.subscription);
    if (!current.supported) {
      deviceSwitch.toggle.disabled = true;
      deviceSwitch.description.textContent = "Notifications are unavailable on this device.";
    } else if (Notification.permission === "denied") {
      deviceSwitch.toggle.disabled = !current.subscription;
      deviceSwitch.description.textContent = "Notifications are blocked. Change permission in your device settings.";
    } else {
      deviceSwitch.toggle.disabled = false;
      deviceSwitch.description.textContent = "Receive notifications on this device.";
    }
  }
  let changingDevice = false;
  function refreshDevice() {
    if (changingDevice) return;
    notificationState().then(state => {
      if (!signal.aborted && !changingDevice) updateDevice(state);
    }).catch(() => {
      if (!signal.aborted && !cachedNotificationState()) deviceSwitch.description.textContent = "Notifications are unavailable. Try again later.";
    });
  }
  const cached = cachedNotificationState();
  if (cached) updateDevice(cached);
  refreshDevice();

  deviceSwitch.toggle.onchange = async () => {
    changingDevice = true;
    const enabled = deviceSwitch.toggle.checked;
    deviceSwitch.toggle.disabled = true;
    try {
      if (enabled) await enableNotifications(await notificationState());
      else await disableNotifications();
    } catch (err) { report(err); }
    try { updateDevice(await notificationState()); }
    catch { if (cachedNotificationState()) updateDevice(cachedNotificationState()); else deviceSwitch.toggle.disabled = false; }
    finally { changingDevice = false; }
  };
  if (signal.aborted) return;
  app.replaceChildren(
    header("Profile", complete ? () => go("/") : null, save),
    el("section", "settings",
      el("label", "settings-field", el("strong", "", "Display name"), name),
      el("div", "settings-row", el("div", "grow", el("strong", "", "Phone number"), el("small", "", user.phoneNumber))),
      deviceSwitch.row,
      activeSwitch.row,
      archivedSwitch.row,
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
    if (action === "notification-preferences") refreshPreferences();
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
  app.replaceChildren(header("My Network", () => go("/profile")), clearable(search), list, add);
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
