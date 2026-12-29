import { connectionService } from "../services/connectionService.js";
import { userService } from "../services/userService.js";
import { hasCompleteLocalIdentity } from "../features/users/identity.js";
import { memberPicker } from "./memberPicker.js";
import { app, avatar, button, confirmDiscardChanges, dismissOnBackdrop, el, form, header, input, labeledField, personCard, report, showDialog, tool } from "./ui.js";
import { cachedNotificationState, notificationState, enableNotifications, disableNotifications, getNotificationPreferences, setNotificationPreferences } from "../services/notifications.js";
import { onDataUpdate } from "../services/pocketbase.js";

export async function profile({ user, go, signal, setNavigationGuard }) {
  const complete = hasCompleteLocalIdentity(user);
  let savedName = user.displayName;
  const name = input("Display name", savedName);
  name.required = true;
  name.maxLength = 80;
  name.autocomplete = "name";
  const phone = input("Phone number", user.phoneNumber, "text");
  phone.readOnly = true;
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

  app.replaceChildren(
    header("Profile", complete ? () => go("/") : null, save),
    el("section", "settings",
      labeledField("Display name", name, { className: "settings-field" }),
      labeledField("Phone number", phone, { className: "settings-field" }),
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

function frontendBuild(page) {
  const script = page.querySelector('script[type="module"][src]')?.getAttribute("src");
  const style = page.querySelector('link[rel="stylesheet"][href]')?.getAttribute("href");
  const js = script?.match(/\/assets\/index-([\w-]+)\.js$/)?.[1];
  const css = style?.match(/\/assets\/index-([\w-]+)\.css$/)?.[1];
  return js && css ? {js, css} : null;
}

async function checkFrontend(loaded) {
  const status = el("p", "", "Checking the live site…");
  status.ariaLive = "polite";
  const probe = el("div", "composer-input", "BBB TEST");
  probe.style.cssText = "position:fixed;visibility:hidden;pointer-events:none";
  document.body.append(probe);
  const trim = getComputedStyle(probe).getPropertyValue("text-box-trim") === "trim-both";
  probe.remove();
  const android = navigator.userAgent.includes("HuddleAndroid/1");
  const dialog = showDialog("Frontend version",
    status,
    el("p", "", "Loaded · " + loaded.js + " / " + loaded.css),
    el("p", "", android ? "Android WebView" : "Browser or PWA"),
    android ? el("p", "", "Native insets · " + (document.documentElement.dataset.native === "android" ? "Active" : "Inactive")) : null,
    android ? el("p", "", "Composer trim · " + (trim ? "Active" : "Inactive")) : null,
  );
  try {
    const response = await fetch("/?build-check=" + Date.now(), { cache:"no-store", signal:AbortSignal.timeout(8000) });
    if (!response.ok) throw Error();
    const live = frontendBuild(new DOMParser().parseFromString(await response.text(), "text/html"));
    if (!live) throw Error();
    if (loaded.js === live.js && loaded.css === live.css) {
      status.textContent = "Up to date";
    } else {
      status.textContent = "Update available · " + live.js + " / " + live.css;
      dialog.append(button("Load latest", () => location.replace("/?refresh=" + Date.now())));
    }
  } catch {
    status.textContent = "Couldn’t verify the live version.";
  }
}

export function openDrawer({ user, go, signOut, signal }) {
  const drawer = el("dialog", "nav-drawer");
  drawer.setAttribute("aria-label", "Main menu");
  let closing;
  function closeDrawer() {
    if (closing) return closing;
    closing = new Promise((resolve) => {
      if (!drawer.open || signal.aborted) return resolve();
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
        drawer.close();
        return resolve();
      }
      drawer.classList.add("closing");
      const finish = () => {
        if (drawer.open) drawer.close();
        resolve();
      };
      drawer.addEventListener("animationend", finish, { once: true });
      setTimeout(finish, 250);
    });
    return closing;
  }
  async function navigate(path) {
    if (closing || signal.aborted) return;
    closeDrawer();
    await go(path);
    if (location.pathname === path && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      app.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: "ease-out" });
    }
  }
  const edit = tool("Edit profile", "pencil", () => navigate("/profile"));
  const huddles = button("Huddles", closeDrawer, "forum");
  huddles.setAttribute("aria-current", "page");
  huddles.autofocus = true;
  const logout = button("Sign out", confirmSignOut, "logout", "drawer-signout");
  drawer.append(
    el("div", "drawer-identity",
      avatar(user),
      el("div", "drawer-name", el("strong", "", user.displayName), edit),
    ),
    el("nav", "",
      huddles,
      button("My Network", () => navigate("/network"), "account-multiple"),
      button("Abandoned Huddles", () => navigate("/abandoned-huddles"), "history"),
      el("hr", ""),
      button("Notifications", () => navigate("/notifications"), "bell"),
    ),
    logout,
  );
  const build = frontendBuild(document);
  if (build) drawer.append(button("Build " + build.js, () => checkFrontend(build), null, "drawer-build"));
  // Keep the closing drawer mounted while the router replaces the page.
  document.body.append(drawer);
  signal.addEventListener("abort", () => {
    if (!closing && drawer.open) drawer.close();
  }, { once: true });
  dismissOnBackdrop(drawer, closeDrawer);
  drawer.addEventListener("cancel", (event) => { event.preventDefault(); closeDrawer(); });
  drawer.onclose = () => drawer.remove();
  drawer.showModal();
  userService.getUser().then(current => {
    if (signal.aborted || !drawer.open) return;
    drawer.querySelector(".avatar").replaceWith(avatar(current));
    drawer.querySelector("strong").textContent = current.displayName;
  }).catch(report);

  async function confirmSignOut() {
    await closeDrawer();
    if (signal.aborted) return;
    let dialog;
    dialog = showDialog(
      "Sign out?",
      el("p", "", "You'll need to sign in again to access your huddles on this device."),
      el("div", "row dialog-actions",
        button("Cancel", () => dialog.close()),
        button("Sign out", async () => {
          dialog.close();
          await signOut();
        }, null, "primary"),
      ),
    );
  }
}

export function notifications({ go, signal }) {
  function switchRow(label, hint) {
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.className = "settings-toggle";
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-label", label);
    toggle.disabled = true;
    const description = el("small", "", hint);
    return { toggle, description, row: el("label", "settings-row", el("div", "grow settings-row-text", el("strong", "", label), description), toggle) };
  }
  const activeSwitch = switchRow("Active huddles", "Default for active huddles.");
  const archivedSwitch = switchRow("Archived huddles", "Default for archived huddles.");
  const deviceSwitch = switchRow("This device", "Receive notifications on this device.");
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
    header("Notifications", () => go("/")),
    el("section", "settings", deviceSwitch.row, activeSwitch.row, archivedSwitch.row),
  );
  const stopCache = onDataUpdate((action) => {
    if (action === "notification-preferences") refreshPreferences();
  });
  signal.addEventListener("abort", stopCache, { once: true });
}

export async function network({ go, signal }) {
  const connections = await connectionService.listConnections();
  if (signal.aborted) return;
  const list = el("div", "network-members");
  let current;
  let grid;
  signal.addEventListener("abort", () => grid?.abort(), { once: true });
  function draw(people) {
    if (current && current.length === people.length && people.every((person, i) =>
      ["id", "displayName", "phoneNumber", "avatarUrl", "tag"].every(key => person[key] === current[i][key]))) return;
    current = people;
    grid?.abort();
    grid = new AbortController();
    list.replaceChildren(people.length ? memberPicker(people, {
      signal: grid.signal,
      onOpen: person => personCard(person, go),
    }) : el("p", "center", "No members yet"));
  }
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
    }, labeledField("Phone number", identifier), error);
    dialog = showDialog("Add member", add);
    identifier.focus();
  }
  const add = button("Add member", showAddMember, "account-plus", "primary fab");
  draw(connections);
  app.replaceChildren(header("My Network", () => go("/")), list, add);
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
