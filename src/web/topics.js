import { watchVisibleChats } from "./chatPrefetch.js";
import { messageService } from "../services/messageService.js";
import { memberPicker } from "./memberPicker.js";
import { onDataUpdate, request } from "../services/pocketbase.js";
import { getNotificationPreferences, setNotificationOverride } from "../services/notifications.js";
import { compareTopics, topicService as topics } from "../services/topicService.js";
import { getConnectionDisplayName, connectionMatchesText } from "../models/connectionDisplay.js";
import {
  createMemberLookup,
  getConnectionIdsForTopicMemberIds,
  getTopicMemberIdsWithoutConnections,
  getTopicFormValidation,
  maxTopicTitleLength,
} from "../features/topics/topicForm.js";
import { isTopicArchived, getNextTopicArchiveTime } from "../features/topics/topicArchive.js";
import { formatHuddleMessageDate } from "../features/messages/messageDates.js";
import { searchIcons } from "../features/topics/iconSearch.js";
import { findDuplicateTopicMatch } from "../features/topics/duplicateTopics.js";
import {
  app,
  avatar,
  button,
  clearable,
  confirmDiscardChanges,
  confirmDialog,
  dismissOnBackdrop,
  el,
  header,
  huddleBadge,
  huddleIcon,
  unreadBadge,
  icon,
  input,
  labeledField,
  report,
  showDialog,
  tool,
} from "./ui.js";

function memberRail(connections, selected, query, change) {
  const rail = el("div", "rail");
  const matches = query ? new Set(connections.filter(c => connectionMatchesText(c, query))) : null;
  for (const c of connections) {
    const active = selected.includes(c.id);
    if (!active && matches?.size && !matches.has(c)) continue;
    const chip = button(
      el("span", "chip-name", getConnectionDisplayName(c)),
      () => {
        if (active) selected.splice(selected.indexOf(c.id), 1);
        else selected.push(c.id);
        change();
      },
      null,
      "chip",
    );
    chip.onmousedown = (event) => event.preventDefault();
    chip.ariaPressed = String(active);
    chip.prepend(avatar(c));
    rail.append(chip);
  }
  return rail;
}

function matchingOldTitle(topic, query) {
  if (!query || topic.title.toLocaleLowerCase().includes(query)) return "";
  return [...(topic.previousTitles || [])].reverse().find(title => title.toLocaleLowerCase().includes(query)) || "";
}

function topicRow(topic, open, members, archived = false, preferences = null, oldTitle = "") {
  const names = members.map(getConnectionDisplayName);
  const row = button("", open, null, "item");
  row.append(
    huddleBadge(topic, archived),
    el("span", "grow huddle-info", el("span", "huddle-title-line", el("strong", "", topic.title), oldTitle && el("span", "huddle-old-title", " (" + oldTitle + ")")), el("small", "", topic.invitation ? "Invited back by " + topic.invitation.from : names.join(", "))),
  );
  const trailing = el("span", "huddle-trailing");
  const indicators = el("span", "huddle-indicators");
  if (preferences && topic.isPinned) {
    const pin = el("span", "huddle-status-icon", icon("push_pin"));
    pin.setAttribute("role", "img");
    pin.setAttribute("aria-label", "Pinned");
    indicators.append(pin);
  }
  const categoryDefault = preferences?.[archived ? "archived" : "active"];
  if (categoryDefault !== undefined && topic.notificationOverride && (topic.notificationOverride === "on") !== categoryDefault) {
    const enabled = topic.notificationOverride === "on";
    const indicator = el("span", "huddle-status-icon", icon(enabled ? "notifications" : "notifications_off"));
    indicator.setAttribute("role", "img");
    indicator.setAttribute("aria-label", enabled ? "Notifications enabled for this huddle" : "Notifications disabled for this huddle");
    indicators.append(indicator);
  }
  if (topic.unreadCount) indicators.append(unreadBadge(topic.unreadCount));
  trailing.append(indicators);
  if (topic.latestMessageAt && !Number.isNaN(new Date(topic.latestMessageAt).getTime())) {
    const date = formatHuddleMessageDate(topic.latestMessageAt);
    const label = el("small", "archive-date", date);
    label.dataset.messageDate = topic.latestMessageAt;
    label.setAttribute("aria-label", "Latest message: " + date);
    trailing.append(label);
  }
  row.append(trailing);
  return row;
}

function refreshHuddleDates(list, signal) {
  const refresh = () => {
    for (const label of list.querySelectorAll("[data-message-date]")) {
      const date = formatHuddleMessageDate(label.dataset.messageDate);
      label.textContent = date;
      label.setAttribute("aria-label", "Latest message: " + date);
    }
  };
  const interval = setInterval(refresh, 60000);
  document.addEventListener("visibilitychange", refresh, { signal });
  signal.addEventListener("abort", () => clearInterval(interval), { once: true });
}

export function leaveGroup(sheet, topic, onLeave) {
  return el("div", "huddle-group", button("Leave", () => {
    sheet.close();
    confirmLeave(topic, onLeave);
  }, "exit_to_app", "item sheet-action danger"));
}

function confirmLeave(topic, onLeave) {
  let dialog;
  const error = el("p", "danger");
  error.setAttribute("role", "alert");
  dialog = showDialog(
    "Leave huddle?",
    el("p", "", `Leave “${topic.title}”?`),
    error,
    el("div", "dialog-actions",
      button("Cancel", () => dialog.close()),
      button("Leave huddle", async () => {
        error.textContent = "";
        try { await topics.leaveTopic(topic.id); }
        catch (err) { error.textContent = err.message || "Could not leave huddle."; return; }
        dialog.close();
        await onLeave();
      }),
    ),
  );
}

export async function home({ go, user, contacts, filters, signal, menuButton, huddles, loadChat }) {
  const search = input("Search huddles and members", filters.query, "search");
  const list = el("div", "huddle-list");
  refreshHuddleDates(list, signal);
  const create = button("Create huddle", () => go("/topics/new"), "add", "primary fab");
  const selected = filters.selected;
  const pressTimers = new Set();
  const pendingTopics = new Map();
  let connections = [];
  let contactsLoaded = false, contactsFailed = false;
  let lookup = createMemberLookup(connections);
  const rows = new WeakMap();
  let all = huddles, preferences = {},
    timer,
    version = 0;
  function updateTopicOptimistically(topic, values, send) {
    let state = pendingTopics.get(topic.id);
    if (!state) { state = { values: {}, queue: [], running: false }; pendingTopics.set(topic.id, state); }
    Object.assign(state.values, values);
    state.queue.push(send);
    Object.assign(topic, values);
    rows.delete(topic);
    if ("isPinned" in values) all.sort(compareTopics);
    draw();
    if (!state.running) processTopicChanges(topic.id, state);
  }
  async function processTopicChanges(topicId, state) {
    state.running = true;
    while (state.queue.length) {
      try { await state.queue[0](); }
      catch (error) { if (!signal.aborted) report(error); }
      state.queue.shift();
    }
    pendingTopics.delete(topicId);
    if (!signal.aborted) load().catch(report);
  }
  function showActions(topic) {
    const sheet = el("dialog", "bottom-sheet");
    sheet.setAttribute("aria-label", "Huddle actions");
    const action = (label, glyph, fn) => button(label, async () => {
      sheet.close();
      await fn();
    }, glyph, "item sheet-action");
    const category = isTopicArchived(topic.autoArchiveAt) ? "archived" : "active";
    const enabled = topic.notificationOverride ? topic.notificationOverride === "on" : preferences?.[category];
    const notificationAction = action(enabled ? "Disable notifications" : "Enable notifications", enabled ? "notifications_off" : "notifications", async () => {
      const value = enabled ? "off" : "on";
      updateTopicOptimistically(topic, { notificationOverride: value }, () => setNotificationOverride(topic.id, value));
    });
    const notificationRow = el("div", "row notification-sheet-row", notificationAction);
    if (topic.notificationOverride) notificationRow.append(tool("Use category default", "reset_settings", async () => {
      sheet.close();
      updateTopicOptimistically(topic, { notificationOverride: null }, () => setNotificationOverride(topic.id, null));
    }));
    sheet.append(
      el("div", "sheet-handle"),
      el("div", "huddle-group",
        action(topic.isPinned ? "Unpin" : "Pin", "push_pin", () => {
          const pinned = !topic.isPinned;
          updateTopicOptimistically(topic, { isPinned: pinned }, () => topics.setTopicPinned(topic.id, pinned));
        }),
        enabled === undefined ? null : notificationRow),
      el("div", "huddle-group",
        action("Huddle settings", huddleIcon("cog-outline"), () => go("/topics/" + topic.id + "/settings"))),
      leaveGroup(sheet, topic, () => { if (!signal.aborted) return load(); }),
    );
    sheet.onclose = () => sheet.remove();
    dismissOnBackdrop(sheet);
    app.append(sheet);
    sheet.showModal();
  }
  function attachActions(row, topic) {
    let timer, start, suppress = false;
    const cancel = () => { clearTimeout(timer); pressTimers.delete(timer); timer = undefined; };
    row.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      cancel();
      suppress = false;
      start = { x: event.clientX, y: event.clientY };
      timer = setTimeout(() => {
        pressTimers.delete(timer);
        timer = undefined;
        if (!row.isConnected || signal.aborted) return;
        suppress = true;
        showActions(topic);
      }, 500);
      pressTimers.add(timer);
    });
    row.addEventListener("pointermove", (event) => {
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) cancel();
    });
    for (const name of ["pointerup", "pointercancel", "pointerleave"]) row.addEventListener(name, cancel);
    row.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      cancel();
      if (!suppress) { suppress = true; showActions(topic); }
    });
    row.addEventListener("click", (event) => {
      if (suppress) { event.preventDefault(); event.stopImmediatePropagation(); suppress = false; }
    }, true);
  }
  function draw() {
    filters.query = search.value;
    const query = search.value.trim().toLocaleLowerCase();
    list.replaceChildren(memberRail(connections, selected, query, draw));
    if (contactsFailed) list.append(button("Retry loading members", contacts.refresh));
    else if (contactsLoaded && !connections.length)
      list.append(
        button("Add people to your network", () => go("/network"), "person_add", "primary"),
      );
    const minute = Math.floor(Date.now() / 60000);
    const active = el("div", "huddle-group");
    const archived = el("div", "huddle-group");
    for (const topic of all) {
      const oldTitle = matchingOldTitle(topic, query);
      if (!oldTitle && !topic.title.toLocaleLowerCase().includes(query)) continue;
      const cached = rows.get(topic);
      const members = cached?.lookup === lookup ? cached.members : lookup(topic.memberIds);
      if (!selected.every(id => members.some(person => person.id === id))) continue;
      const expired = isTopicArchived(topic.autoArchiveAt);
      let row = cached?.row;
      if (!row || minute !== cached.minute || members !== cached.members || expired !== cached.expired ||
          oldTitle !== cached.oldTitle || preferences !== cached.preferences) {
        row = topicRow(topic, () => go("/topics/" + topic.id), members, expired, preferences, oldTitle);
        row.dataset.topicId = topic.id;
        row.title = "Hold for huddle actions";
        attachActions(row, topic);
        rows.set(topic, { row, minute, lookup, members, expired, oldTitle, preferences });
      }
      (expired ? archived : active).append(row);
    }
    if (!active.childElementCount && !archived.childElementCount)
      list.append(el("p", "center", !contactsLoaded && selected.length ? "Loading members…" :
        all.length ? "No matching huddles" : "No huddles yet"));
    if (active.childElementCount) list.append(active);
    if (archived.childElementCount) list.append(archived);
    schedulePrefetch();
    clearTimeout(timer);
    const next = getNextTopicArchiveTime(all);
    if (next) timer = setTimeout(draw, Math.min(2147483647, next - Date.now() + 1));
  }
  function updateContacts(updated) {
    contactsFailed = !updated;
    connections = updated || [];
    contactsLoaded = true;
    lookup = createMemberLookup(connections);
    if (connections.length && !create.isConnected) app.append(create);
    if (!connections.length) create.remove();
    draw();
  }
  async function load() {
    const request = ++version;
    const data = await topics.listTopics();
    if (signal.aborted || request !== version) return;
    const known = new Set(connections.map(person => person.id));
    if (contactsLoaded && !contactsFailed && data.some(t => t.memberIds.some(id => id !== user.id && !known.has(id)))) {
      contacts.refresh();
    }
    all = data.map(topic => ({ ...topic, ...pendingTopics.get(topic.id)?.values }));
    if (pendingTopics.size) all.sort(compareTopics);
    draw();
  }
  search.oninput = draw;
  if (signal.aborted) return;
  const profile = button("", () => go("/profile"), avatar(user), "tool profile-button");
  profile.ariaLabel = "Profile";
  const bar = el("header", "app-bar",
    el("div", "home-search", menuButton(), clearable(search), profile),
  );
  app.replaceChildren(
    bar,
    list,
  );
  let queueVisibleChats;
  function schedulePrefetch() {
    if (signal.aborted) return;
    queueVisibleChats ??= watchVisibleChats(list, bar, signal, loadChat, id => messageService.prefetchChat(id));
    queueVisibleChats();
  }
  contacts.showWith(updateContacts);
  if (!contactsLoaded) draw();
  async function refreshPreferences() {
    const updated = await getNotificationPreferences();
    if (signal.aborted) return;
    preferences = updated;
    draw();
  }
  refreshPreferences().catch(report);
  const stopCache = onDataUpdate((action) => {
    if (action === "topics") load().catch(report);
    if (action === "notification-preferences") refreshPreferences().catch(report);
  });
  signal.addEventListener("abort", stopCache, { once: true });
  signal.addEventListener("abort", () => { clearTimeout(timer); for (const id of pressTimers) clearTimeout(id); pressTimers.clear(); }, { once: true });
  const stop = await topics.subscribeToTopicChanges(() => load().catch(report));
  if (signal.aborted) return stop();
  signal.addEventListener("abort", stop);
  await load();
}

export async function pickHuddle(currentId, connections, signal, select) {
  const all = (await topics.listTopics()).filter((t) => t.id !== currentId);
  if (signal.aborted) return;
  const search = input("Search huddles", "", "search");
  const list = el("div", "huddle-group");
  const lookup = createMemberLookup(connections);
  const dialog = el("dialog", "huddle-picker",
    el("div", "", header("Link huddle", () => dialog.close()), clearable(search), list));
  dialog.setAttribute("aria-label", "Link huddle");
  function draw() {
    const query = search.value.trim().toLocaleLowerCase();
    list.replaceChildren();
    for (const t of all) {
      const oldTitle = matchingOldTitle(t, query);
      if (!oldTitle && !t.title.toLocaleLowerCase().includes(query)) continue;
      const choose = () => { select(t); dialog.close(); };
      list.append(el("div", "row huddle-card",
        topicRow(t, choose, lookup(t.memberIds), isTopicArchived(t.autoArchiveAt), null, oldTitle),
        tool("Attach " + t.title, "add", choose)));
    }
    if (!list.childElementCount) list.append(el("p", "center", all.length ? "No matching huddles" : "No other huddles"));
  }
  search.oninput = draw;
  draw();
  const close = () => dialog.close();
  signal.addEventListener("abort", close, { once: true });
  dialog.onclose = () => { signal.removeEventListener("abort", close); dialog.remove(); };
  app.append(dialog);
  dialog.showModal();
}

export async function abandoned({ go, signal, menuButton }) {
  let all = [], version = 0;
  const search = input("Search huddles", "", "search");
  const list = el("div", "huddle-group");
  async function rejoin(t) {
    if (!t.invitation && !(await confirmDialog("Rejoin huddle?", "Rejoin “" + t.title + "” and regain access to its messages?", "Rejoin"))) return;
    await topics.rejoinTopic(t.id);
    if (!signal.aborted) go("/topics/" + t.id, true);
  }
  async function ignore(t,silence) {
    const invitation = t.invitation;
    t.invitation = null;
    all.sort(compareTopics);
    draw();
    try {
      await request("ignore-invitation",{topicId:t.id,invitationId:invitation.id,silence});
    } catch (error) {
      t.invitation = invitation;
      all.sort(compareTopics);
      if (!signal.aborted) { draw(); refresh().catch(report); }
      throw error;
    }
  }
  function options(t) {
    const sheet = el("dialog","bottom-sheet");
    sheet.ariaLabel = t.title;
    const action = (label,glyph,run,style = "") => button(label,() => { sheet.close(); return run(); },glyph,"item sheet-action " + style);
    sheet.append(el("div","sheet-handle"),el("div","huddle-group",
      action("Rejoin","login",() => rejoin(t)),
      action("Ignore",huddleIcon("close"),() => ignore(t,false))),
      el("div","huddle-group",
        action("Ignore and silence",huddleIcon("bell-off-outline"),() => ignore(t,true),"danger")));
    dismissOnBackdrop(sheet);
    sheet.onclose = () => sheet.remove();
    app.append(sheet);
    sheet.showModal();
  }
  function draw() {
    list.replaceChildren();
    const query = search.value.trim().toLocaleLowerCase();
    const items = all.filter(t => t.title.toLocaleLowerCase().includes(query) || matchingOldTitle(t,query));
    if (!items.length) list.append(el("p","center",all.length ? "No matching huddles" : "No abandoned huddles"));
    for (const t of items) {
      const open = () => t.invitation ? options(t) : rejoin(t);
      list.append(el("div", "row huddle-card"+(t.invitation ? " invited" : ""),
        topicRow(t,open,[],false,null,matchingOldTitle(t,query)),
        t.invitation ? tool("Invitation options",huddleIcon("dots-vertical"),open) : tool("Rejoin "+t.title,"login",open)));
    }
  }
  async function refresh() {
    const token = ++version;
    const items = await topics.listAbandonedTopics();
    if (signal.aborted || token !== version) return;
    all = items;
    draw();
    if (document.hidden) return;
    const ids = all.filter(t => t.invitation && !t.invitation.seen).map(t => t.invitation.id);
    if (ids.length) await request("see-invitations",{ids});
  }
  search.oninput = draw;
  app.replaceChildren(header("Abandoned Huddles",menuButton()),clearable(search),list);
  const update = () => refresh().catch(report);
  document.addEventListener("visibilitychange",() => { if (!document.hidden) update(); },{signal});
  topics.subscribeToTopicChanges(m => {
    if (m.status === "left" || all.some(t => t.id === m.topic)) update();
  }).then(stop => signal.aborted ? stop() : signal.addEventListener("abort",stop,{once:true})).catch(report);
  await refresh();
}

async function pickIcon(select, signal) {
  if (signal.aborted) return;
  const search = input("Search icons");
  search.classList.add("icon-search");
  const grid = el("div", "icon-grid");
  const dialog = showDialog(
    "Huddle icon",
    clearable(search),
    grid,
    el("div", "dialog-actions", button("Cancel", () => dialog.close()), button("Reset", () => choose(""))),
  );
  grid.textContent = "Loading icons…";
  const close = () => dialog.close();
  signal.addEventListener("abort", close, { once: true });
  dialog.addEventListener("close", () => signal.removeEventListener("abort", close), { once: true });
  const [{ materialCommunityIconSearchTerms }, { materialCommunityIconNames }] = await Promise.all([
    import("../features/topics/data/materialCommunityIconSearchTerms.js"),
    import("../features/topics/data/materialCommunityIconNames.js"),
  ]).catch(error => { dialog.close(); throw error; });
  if (!dialog.open || signal.aborted) return;
  let matches = [], rendered = 0;
  function choose(name) {
    select(name);
    dialog.close();
  }
  function appendIcons() {
    const end = Math.min(rendered + 120, matches.length);
    for (; rendered < end; rendered++) {
      const name = matches[rendered];
      grid.append(tool(name, huddleIcon(name), () => choose(name)));
    }
  }
  grid.onscroll = () => {
    if (grid.scrollTop + grid.clientHeight >= grid.scrollHeight - 120 && rendered < matches.length) appendIcons();
  };
  search.oninput = () => {
    matches = searchIcons(materialCommunityIconNames, materialCommunityIconSearchTerms, search.value);
    rendered = 0;
    grid.replaceChildren();
    grid.scrollTop = 0;
    appendIcons();
  };
  search.oninput();
}

export function topicForm({ go, connections, filters, signal, closeEditor, setNavigationGuard, onSaved }, topic, container = app) {
  const title = input("Huddle title", topic?.title ?? filters.query.trim());
  title.required = true;
  title.maxLength = maxTopicTitleLength;
  const date = input("Auto-archive", topic?.autoArchiveAt?.slice(0, 10), "date");
  date.id = "huddle-archive-date";
  const dateCalendar = icon("calendar_today");
  dateCalendar.classList.add("archive-date-calendar");
  const clearDate = tool("Clear archive date", "close_small", () => {
    date.value = "";
    updateDateField();
  });
  clearDate.classList.add("archive-date-clear");
  const datePlaceholder = el("span", "archive-date-placeholder", "Optional");
  datePlaceholder.ariaHidden = "true";
  const dateControl = el("div", "archive-date-control", date, datePlaceholder, dateCalendar, clearDate);
  title.id = "huddle-title";

  const original = topic ? getConnectionIdsForTopicMemberIds(topic.memberIds, connections) : [];
  const selected = [...(topic ? original : filters.selected)];
  const initialSelected = new Set(topic ? selected : []);
  const fixed = topic ? getTopicMemberIdsWithoutConnections(topic.memberIds, connections) : [];
  const tracking = input("Track participation","","checkbox");
  const initialTracking = !!topic?.participation;
  tracking.checked = initialTracking;
  tracking.onchange = updateActions;
  const initialTitle = topic ? title.value : "";
  const initialDate = date.value;
  const initialIcon = topic?.icon || "";
  let glyph = initialIcon;
  let saved = false;
  const changed = () => !saved && (tracking.checked !== initialTracking || title.value !== initialTitle || date.value !== initialDate || glyph !== initialIcon ||
    selected.length !== initialSelected.size || selected.some((id) => !initialSelected.has(id)));
  const guard = () => changed() ? confirmDiscardChanges() : Promise.resolve(true);
  guard.hasChanges = changed;
  setNavigationGuard(guard);

  const invitations = topic ? request("invitation-options",{topicId:topic.id}) : null;
  const members = memberPicker(connections, { selected, updateActions, signal, invitations, answers:topic?.participation?.answers });
  const membersField = labeledField("Members", members, { group: true, labelId: "members-label", className: "huddle-field member-section" });
  if (!connections.length) membersField.append(button("Add network members", () => go("/network")));
  const picker = button("", () => pickIcon((name) => {
    glyph = name;
    picker.replaceChildren(name ? huddleIcon(name) : icon("category"));
    updateActions();
  }, signal), null, "huddle-icon-picker");
  picker.setAttribute("aria-label", "Change huddle icon");
  picker.append(glyph ? huddleIcon(glyph) : icon("category"));

  async function saveChanges() {
    const check = getTopicFormValidation({ title: title.value, selectedConnectionIds: selected, autoArchiveDate: date.value });
    if ((!topic && !check.hasRequiredSubmitFields) || !check.trimmedTitle || check.isOverTitleLimit || check.autoArchiveIsInvalid)
      throw Error("Enter a title of up to 80 characters and select at least one member.");
    if (check.trimmedTitle !== topic?.title) {
      const all = await topics.listTopics();
      if (signal.aborted) return;
      const match = findDuplicateTopicMatch(check.trimmedTitle, all.filter((t) => t.id !== topic?.id));
      if (match?.level === "prevent") throw Error("A similar huddle already exists. Try “" + match.topic.title + "”.");
      if (match && !(await confirmDialog("Similar huddle", "Similar to “" + match.topic.title + "”. Continue?"))) return;
    }
    const additions = selected.filter(id => !initialSelected.has(id));
    if (topic && additions.length) {
      const options = await invitations;
      if (signal.aborted) return;
      const invited = connections.filter(c => additions.includes(c.id) && options[c.id] === "invite");
      const names = invited.map(getConnectionDisplayName).join(", ");
      const inviteOnly = invited.length === additions.length;
      const prompt = invited.length ? names + " will receive an invitation to rejoin. They can read the message history once they accept." : "";
      const details = inviteOnly ? prompt : [prompt,"New members can read the message history immediately."].filter(Boolean).join(" ");
      if (!(await confirmDialog(inviteOnly ? "Invite back?" : invited.length ? "Add and invite members?" : "Add members?",details,inviteOnly ? "Invite" : "Continue"))) return;
    }
    if (initialTracking && !tracking.checked &&
        !(await confirmDialog("Stop tracking participation?","Everyone’s responses and notes will be cleared.","Stop tracking"))) return;
    const data = {
      ...(tracking.checked !== initialTracking ? {trackParticipation:tracking.checked,roundId:topic?.participation?.id} : {}),
      title: check.trimmedTitle,
      icon: glyph,
      autoArchiveAt: check.parsedAutoArchiveAt,
      memberIds: [...new Set([...selected, ...fixed])],
      ...(topic ? {additions} : {}),
    };
    const result = topic ? await topics.updateTopic(topic.id, data) : await topics.createTopic(data);
    if (signal.aborted) return;
    saved = true;
    filters.selected = [];
    filters.query = "";
    if (onSaved) onSaved(result);
    else go("/topics/" + result.id, true);
  }
  const save = button(topic ? "Save" : "Create", saveChanges);
  function updateActions() {
    save.style.display = changed() ? "" : "none";
  }
  title.oninput = updateActions;
  function updateDateField() {
    date.classList.toggle("empty-date", !date.value);
    datePlaceholder.hidden = !!date.value;
    dateCalendar.hidden = !!date.value;
    clearDate.hidden = !date.value;
    updateActions();
  }
  date.oninput = updateDateField;
  date.onchange = updateDateField;
  updateDateField();
  container.replaceChildren(
    header(topic ? "Huddle settings" : "New huddle", tool("Close", "close", closeEditor), save),
    el("div", "stack huddle-settings editor",
      el("div", "huddle-fields-row",
        labeledField("Icon and title", el("div", "huddle-title-control", picker, title), { target: title, className: "huddle-field" }),
        labeledField("Archive date", dateControl, { target: date, className: "huddle-field" }),
      ),
      el("label","row checkbox-row","Track participation",tracking),
      membersField,
    ),
  );
}
