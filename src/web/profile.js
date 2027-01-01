import { connectionService } from "../services/connectionService.js";
import { userService } from "../services/userService.js";
import { hasCompleteLocalIdentity } from "../features/users/identity.js";
import { memberPicker } from "./memberPicker.js";
import { fadeIn } from "./motion.js";
import { app, avatar, button, confirmDiscardChanges, dismissOnBackdrop, el, form, header, input, labeledField, personCard, report, showDialog, tool } from "./ui.js";
import { cachedNotificationState, notificationState, enableNotifications, disableNotifications, getNotificationPreferences, setNotificationPreferences } from "../services/notifications.js";
import { onDataUpdate } from "../services/pocketbase.js";

export async function profile({ user, go, signal, closeEditor, setNavigationGuard }) {
  const complete = hasCompleteLocalIdentity(user);
  const portrait = el("div", "profile-avatar", avatar(user));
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
      applyProfile(updated);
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
    header("Profile", complete ? tool("Close", "close", closeEditor) : null, save),
    el("section", "settings editor",
      portrait,
      labeledField("Display name", name, { className: "settings-field" }),
      labeledField("Phone number", phone, { className: "settings-field" }),
    ),
  );
  function updateName(current) {
    if (signal.aborted || document.activeElement === name || isDirty()) return;
    applyProfile(current);
  }
  function applyProfile(current) {
    portrait.replaceChildren(avatar(current));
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
  const android = navigator.userAgent.includes("HuddleAndroid/1");
  const dialog = showDialog("Frontend version",
    status,
    el("p", "", "Loaded · " + loaded.js + " / " + loaded.css),
    el("p", "", android ? "Android WebView" : "Browser or PWA"),
    android ? el("p", "", "Native insets · " + (document.documentElement.dataset.native === "android" ? "Active" : "Inactive")) : null,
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
      dialog.querySelector(".dialog-actions").append(button("Load latest", () => location.replace("/?refresh=" + Date.now())));
    }
  } catch {
    status.textContent = "Couldn’t verify the live version.";
  }
}

export function openDrawer({ go, signOut, signal, path: currentPath, menu }) {
  const drawer = el("dialog", "nav-drawer");
  drawer.setAttribute("aria-label", "Main menu");
  let closing;
  function closeDrawer() {
    if (closing) return closing;
    closing = new Promise((resolve) => {
      if (!drawer.open || signal.aborted) return resolve();
      drawer.classList.add("closing");
      const finish = () => {
        if (drawer.open) drawer.close();
        resolve();
      };
      const exit = drawer.getAnimations().find(animation => animation.animationName === "drawer-out");
      if (exit) exit.finished.then(finish, finish);
      else finish();
    });
    return closing;
  }
  async function navigate(path) {
    if (closing || signal.aborted) return;
    if (path === currentPath) return closeDrawer();
    closeDrawer();
    await go(path);
    if (location.pathname === path) fadeIn(app);
  }
  function destination(label, glyph, path) {
    const item = button(label, () => navigate(path), glyph);
    if (path === "/abandoned-huddles") {
      item.classList.add("abandoned-link");
      item.classList.toggle("invitation-dot",menu?.classList.contains("invitation-dot"));
    }
    if (currentPath === path) {
      item.setAttribute("aria-current", "page");
      item.autofocus = true;
    }
    return item;
  }
  const logout = button("Sign out", confirmSignOut, "logout", "drawer-signout");
  drawer.append(
    el("h2", "drawer-title", "Huddle"),
    el("nav", "",
      destination("Huddles", "forum", "/"),
      destination("My Network", "group", "/network"),
      destination("Abandoned Huddles", "history", "/abandoned-huddles"),
      el("hr", ""),
      destination("Notifications", "notifications", "/notifications"),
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

  async function confirmSignOut() {
    await closeDrawer();
    if (signal.aborted) return;
    let dialog;
    dialog = showDialog(
      "Sign out?",
      el("p", "", "You'll need to sign in again to access your huddles on this device."),
      el("div", "dialog-actions",
        button("Cancel", () => dialog.close()),
        button("Sign out", async () => {
          dialog.close();
          await signOut();
        }),
      ),
    );
  }
}

export function notifications({ menuButton, signal }) {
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
    } else if (current.native && current.blocked) {
      deviceSwitch.toggle.disabled = false;
      deviceSwitch.description.textContent = "Allow notifications when prompted or in Android settings.";
    } else if (window.Notification?.permission === "denied") {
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
    header("Notifications", menuButton()),
    el("section", "settings", deviceSwitch.row, activeSwitch.row, archivedSwitch.row),
  );
  const stopCache = onDataUpdate((action) => {
    if (action === "notification-preferences") refreshPreferences();
  });
  signal.addEventListener("abort", stopCache, { once: true });
}

export function network({ menuButton, signal, contacts }) {
  const list = el("div", "network-members", el("p", "center", "Loading members…"));
  let current;
  let grid;
  signal.addEventListener("abort", () => grid?.abort(), { once: true });
  function draw(people) {
    if (!people) return list.replaceChildren(button("Retry loading members", contacts.refresh));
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
      contacts.refresh();
    }, labeledField("Phone number", identifier), error);
    const submit = add.querySelector("button[type=submit]");
    submit.classList.remove("primary");
    add.append(el("div", "dialog-actions", button("Cancel", () => dialog.close()), submit));
    dialog = showDialog("Add member", add);
    identifier.focus();
  }
  const add = button("Add member", showAddMember, "person_add", "primary fab");
  app.replaceChildren(header("My Network", menuButton()), list, add);
  contacts.showWith(draw);
}
