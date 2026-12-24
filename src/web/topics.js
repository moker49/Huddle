import { connectionService } from "../services/connectionService.js";
import { openDrawer } from "./profile.js";
import { onDataUpdate } from "../services/pocketbase.js";
import { getNotificationPreferences, setNotificationOverride } from "../services/notifications.js";
import { topicService as topics } from "../services/topicService.js";
import { getConnectionDisplayName, connectionMatchesText } from "../models/connectionDisplay.js";
import {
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
  icon,
  input,
  report,
  showDialog,
  tool,
} from "./ui.js";

function members(connections, selected, query, change) {
  const rail = el("div", "rail");
  const matches = connections.filter((c) => connectionMatchesText(c, query));
  for (const c of connections) {
    const active = selected.includes(c.id);
    if (!active && matches.length && !matches.includes(c)) continue;
    const chip = button(
      getConnectionDisplayName(c),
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

function topicRow(topic, open, connections, archived = false, preferences = null) {
  const ids = getConnectionIdsForTopicMemberIds(topic.memberIds, connections);
  const names = connections.filter((c) => ids.includes(c.id)).map(getConnectionDisplayName);
  const row = button("", open, null, "item");
  row.append(
    el("span", archived ? "badge archived-icon" : "badge", topic.icon ? icon(topic.icon) : topic.title[0].toUpperCase()),
    el("span", "grow", el("strong", "", topic.title), el("small", "", names.join(", "))),
  );
  const trailing = el("span", "huddle-trailing");
  const indicators = el("span", "huddle-indicators");
  if (preferences && topic.isPinned) {
    const pin = el("span", "huddle-status-icon", icon("pin"));
    pin.setAttribute("role", "img");
    pin.setAttribute("aria-label", "Pinned");
    indicators.append(pin);
  }
  if (preferences && topic.notificationOverride && (topic.notificationOverride === "on") !== preferences[archived ? "archived" : "active"]) {
    const enabled = topic.notificationOverride === "on";
    const indicator = el("span", "huddle-status-icon", icon(enabled ? "bell" : "bell-off"));
    indicator.setAttribute("role", "img");
    indicator.setAttribute("aria-label", enabled ? "Notifications enabled for this huddle" : "Notifications disabled for this huddle");
    indicators.append(indicator);
  }
  if (topic.unreadCount) {
    const count = el("span", "count", String(topic.unreadCount));
    count.setAttribute("aria-label", topic.unreadCount + " unread messages");
    indicators.append(count);
  }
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

function confirmLeave(topic, onLeave) {
  let dialog;
  const error = el("p", "danger");
  error.setAttribute("role", "alert");
  dialog = showDialog(
    "Leave huddle?",
    el("p", "", `Leave “${topic.title}”?`),
    error,
    el("div", "row dialog-actions",
      button("Cancel", () => dialog.close()),
      button("Leave huddle", async () => {
        error.textContent = "";
        try { await topics.leaveTopic(topic.id); }
        catch (err) { error.textContent = err.message || "Could not leave huddle."; return; }
        dialog.close();
        await onLeave();
      }, null, "primary"),
    ),
  );
}

export async function home({ go, user, connections, filters, signal, signOut }) {
  const search = input("Search huddles and members", filters.query, "search");
  const list = el("div", "list");
  refreshHuddleDates(list, signal);
  const create = button("Create huddle", () => go("/topics/new"), "plus", "primary fab");
  const selected = filters.selected;
  const pressTimers = new Set();
  const pendingTopics = new Map();
  let all = [], preferences,
    timer,
    version = 0;
  function updateTopicOptimistically(topic, values, send) {
    let state = pendingTopics.get(topic.id);
    if (!state) { state = { values: {}, queue: [], running: false }; pendingTopics.set(topic.id, state); }
    Object.assign(state.values, values);
    state.queue.push(send);
    Object.assign(topic, values);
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
    const action = (label, glyph, fn, style = "") => button(label, async () => {
      sheet.close();
      await fn();
    }, glyph, "item sheet-action " + style);
    const category = isTopicArchived(topic.autoArchiveAt) ? "archived" : "active";
    const enabled = topic.notificationOverride ? topic.notificationOverride === "on" : preferences[category];
    const notificationAction = action(enabled ? "Disable notifications" : "Enable notifications", enabled ? "bell-off" : "bell", async () => {
      const value = enabled ? "off" : "on";
      updateTopicOptimistically(topic, { notificationOverride: value }, () => setNotificationOverride(topic.id, value));
    });
    const notificationRow = el("div", "row notification-sheet-row", notificationAction);
    if (topic.notificationOverride) notificationRow.append(tool("Use category default", "cog-refresh", async () => {
      sheet.close();
      updateTopicOptimistically(topic, { notificationOverride: null }, () => setNotificationOverride(topic.id, null));
    }));
    sheet.append(
      el("div", "sheet-handle"),
      el("div", "huddle-group",
      notificationRow,
      action(topic.isPinned ? "Unpin" : "Pin", "pin", async () => {
        const pinned = !topic.isPinned;
        updateTopicOptimistically(topic, { isPinned: pinned }, () => topics.setTopicPinned(topic.id, pinned));
      }),
      action("Settings", "cog", () => go("/topics/" + topic.id + "/settings"))),
      el("div", "huddle-group",
      action("Leave", "exit-to-app", () => confirmLeave(topic, async () => {
        if (!signal.aborted) await load();
      }), "danger")),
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
    list.replaceChildren(members(connections, selected, query, draw));
    if (!connections.length)
      list.append(
        button("Add people to your network", () => go("/network"), "account-plus", "primary"),
      );
    const visible = all.filter((t) => {
      const ids = getConnectionIdsForTopicMemberIds(t.memberIds, connections);
      return (
        t.title.toLocaleLowerCase().includes(query) && selected.every((id) => ids.includes(id))
      );
    });
    if (!visible.length)
      list.append(el("p", "center", all.length ? "No matching huddles" : "No huddles yet"));
    for (const archived of [false, true]) {
      const group = visible.filter((t) => isTopicArchived(t.autoArchiveAt) === archived);
      if (!group.length) continue;
      const cards = el("div", "huddle-group");
      for (const t of group) {
        const path = "/topics/" + t.id;
        const row = topicRow(t, () => go(path), connections, archived, preferences);
        row.title = "Hold for huddle actions";
        attachActions(row, t);
        cards.append(row);
      }
      list.append(cards);
    }
    clearTimeout(timer);
    const next = getNextTopicArchiveTime(all);
    if (next) timer = setTimeout(draw, Math.min(2147483647, next - Date.now() + 1));
  }
  async function load() {
    const request = ++version;
    const data = await topics.listTopics();
    if (signal.aborted || request !== version) return;
    if (
      data.some((t) =>
        t.memberIds.some((id) => id !== user.id && !connections.some((c) => c.id === id)),
      )
    ) {
      const updated = await connectionService.listConnections();
      if (signal.aborted || request !== version) return;
      connections = updated;
      if (connections.length && !create.isConnected) app.append(create);
    }
    all = data.map((topic) => ({ ...topic, ...pendingTopics.get(topic.id)?.values }));
    draw();
  }
  search.oninput = draw;
  [all, preferences] = await Promise.all([topics.listTopics(), getNotificationPreferences()]);
  if (signal.aborted) return;
  draw();
  const bar = el("header", "row home-app-bar",
    tool("Menu", "menu", () => openDrawer({ user, go, signOut, signal })),
    el("div", "home-search", clearable(search)),
  );
  app.replaceChildren(
    bar,
    list,
  );
  if (connections.length) app.append(create);
  const stopCache = onDataUpdate((action) => {
    if (action === "topics") load().catch(report);
    if (action === "notification-preferences") getNotificationPreferences().then((updated) => { if (!signal.aborted) { preferences = updated; draw(); } }).catch(report);
    if (action === "contacts") {
      connectionService.listConnections().then((updated) => {
        if (signal.aborted) return;
        connections = updated;
        if (connections.length && !create.isConnected) app.append(create);
        if (!connections.length) create.remove();
        draw();
      }).catch(report);
    }
  });
  signal.addEventListener("abort", stopCache, { once: true });
  connectionService.listConnections().then((updated) => {
    if (signal.aborted) return;
    connections = updated;
    if (connections.length && !create.isConnected) app.append(create);
    if (!connections.length) create.remove();
    draw();
  }).catch(report);
  signal.addEventListener("abort", () => { clearTimeout(timer); for (const id of pressTimers) clearTimeout(id); pressTimers.clear(); }, { once: true });
  const stop = await topics.subscribeToTopicChanges(() => load().catch(report));
  if (signal.aborted) return stop();
  signal.addEventListener("abort", stop);
  await load();
}

export async function abandoned({ go, signal }) {
  let all = await topics.listAbandonedTopics();
  if (signal.aborted) return;
  const search = input("Search huddles", "", "search");
  const list = el("div", "huddle-group");
  refreshHuddleDates(list, signal);
  function draw() {
    list.replaceChildren();
    const query = search.value.trim().toLocaleLowerCase();
    const items = all.filter((topic) => topic.title.toLocaleLowerCase().includes(query));
    if (!items.length) list.append(el("p", "center", all.length ? "No matching huddles" : "No abandoned huddles"));
    for (const t of items) {
      const rejoin = async () => {
        if (!(await confirmDialog("Rejoin huddle?", "Rejoin “" + t.title + "” and regain access to its messages?", "Rejoin"))) return;
        await topics.rejoinTopic(t.id);
        if (!signal.aborted) go("/topics/" + t.id, true);
      };
      list.append(el("div", "row huddle-card", topicRow(t, rejoin, []), tool("Rejoin " + t.title, "login", rejoin)));
    }
  }
  search.oninput = draw;
  draw();
  app.replaceChildren(header("Abandoned Huddles", () => go("/")), clearable(search), list);
  const stopCache = onDataUpdate((action) => {
    if (action === "abandoned") topics.listAbandonedTopics().then((items) => {
      if (!signal.aborted) { all = items; draw(); }
    }).catch(report);
  });
  signal.addEventListener("abort", stopCache, { once: true });
  topics.listAbandonedTopics().then((items) => {
    if (!signal.aborted) { all = items; draw(); }
  }).catch(report);
}

async function pickIcon(select, signal) {
  const [{ materialCommunityIconSearchTerms }, { materialCommunityIconNames }] = await Promise.all([
    import("../features/topics/data/materialCommunityIconSearchTerms.js"),
    import("../features/topics/data/materialCommunityIconNames.js"),
  ]);
  if (signal.aborted) return;
  const search = input("Search icons");
  search.classList.add("icon-search");
  const grid = el("div", "grid");
  const dialog = showDialog(
    "Huddle icon",
    clearable(search),
    grid,
    el("div", "row dialog-actions", button("Reset", () => choose(""))),
  );
  let matches = [], rendered = 0;
  function choose(name) {
    select(name);
    dialog.close();
  }
  function appendIcons() {
    const end = Math.min(rendered + 120, matches.length);
    for (; rendered < end; rendered++) {
      const name = matches[rendered];
      grid.append(tool(name, name, () => choose(name)));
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

function memberPicker(connections, selected, updateActions, signal) {
  const people = [...connections];
  const samples = new Set();
  if (new URLSearchParams(location.search).get("debug") === "true") {
    for (const letter of "ABDEGHJKLMOPRSTVWY") {
      for (let i = 1; i <= 6; i++) {
        const sample = { displayName: letter + " Test " + i };
        samples.add(sample);
        people.push(sample);
      }
    }
  }
  const name = getConnectionDisplayName;
  const initial = person => name(person).normalize("NFD").toUpperCase().match(/^[A-Z]/)?.[0] ?? "#";
  const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
  people.sort((a, b) => initial(a).localeCompare(initial(b)) || collator.compare(name(a), name(b)));
  const chosen = new Set(people.filter(person => selected.includes(person.id)));
  const grid = el("div", "member-grid");
  const scroll = el("div", "member-scroll", grid);
  const index = el("div", "member-index");
  const root = el("div", "member-picker", scroll, index);
  root.setAttribute("role", "group");
  root.setAttribute("aria-labelledby", "members-label");
  const originals = new Map();
  const keys = ["Selected", "All", ...new Set(people.map(initial))];
  let filter = "All";
  const empty = el("p", "center", "No members selected");
  scroll.append(empty);
  const check = tool("Selected members", "check", () => applyFilter("Selected"));
  index.append(check);
  for (const key of keys.slice(1)) {
    index.append(button(el("span", "", key), () => applyFilter(key)));
  }
  index.hidden = true;
  function chipFor(person) {
    const chip = button("", () => {
      if (chosen.has(person)) chosen.delete(person);
      else chosen.add(person);
      if (!samples.has(person)) {
        if (chosen.has(person)) selected.push(person.id);
        else selected.splice(selected.indexOf(person.id), 1);
        updateActions();
      }
      originals.get(person).setAttribute("aria-pressed", String(chosen.has(person)));
      renderMembers();
    }, null, "chip member-grid-item");
    chip.setAttribute("aria-pressed", String(chosen.has(person)));
    chip.onmousedown = event => event.preventDefault();
    chip.append(avatar(person), el("span", "member-grid-name", name(person)));
    return chip;
  }
  for (const person of people) {
    const chip = chipFor(person);
    originals.set(person, chip);
    grid.append(chip);
  }
  function renderMembers() {
    for (const [person, chip] of originals) {
      if (index.hidden) chip.hidden = false;
      else if (filter === "Selected") chip.hidden = !chosen.has(person);
      else if (filter === "All") chip.hidden = false;
      else chip.hidden = initial(person) !== filter;
    }
    empty.hidden = filter !== "Selected" || chosen.size > 0;
    Array.from(index.children).forEach((item, i) => {
      item.setAttribute("aria-pressed", String(keys[i] === filter));
    });
    check.classList.toggle("has-selection", chosen.size > 0);
  }
  function applyFilter(key) {
    if (key === filter) return;
    filter = key;
    renderMembers();
    scroll.scrollTop = 0;
  }
  renderMembers();
  let highlighted = -1;
  function highlight(position) {
    if (position === highlighted) return;
    highlighted = position;
    // Move only the glyphs so pointer coordinates always map to the same rows.
    Array.from(index.children).forEach((item, i) => {
      const distance = Math.abs(i - position);
      if (position >= 0 && distance <= 6) {
        item.dataset.distance = distance;
        item.style.setProperty("--direction", Math.sign(i - position));
      } else {
        delete item.dataset.distance;
        item.style.removeProperty("--direction");
      }
    });
  }
  function scrub(event, navigate) {
    const bounds = index.getBoundingClientRect();
    const position = Math.floor((event.clientY - bounds.top) / bounds.height * keys.length);
    const current = Math.max(0, Math.min(keys.length - 1, position));
    highlight(current);
    if (navigate) applyFilter(keys[current]);
  }
  index.onpointerdown = event => {
    index.setPointerCapture(event.pointerId);
    scrub(event, true);
  };
  index.onpointermove = event => {
    const dragging = index.hasPointerCapture(event.pointerId);
    if (dragging || event.pointerType === "mouse") scrub(event, dragging);
  };
  index.onpointerleave = event => {
    if (!index.hasPointerCapture(event.pointerId)) highlight(-1);
  };
  index.onlostpointercapture = () => highlight(-1);
  // Decide whether the index fits using the full grid, even during filtering.
  let fullHeight = 0;
  const observer = new ResizeObserver(() => {
    if (filter === "All") fullHeight = grid.offsetHeight;
    const overflow = fullHeight > scroll.clientHeight;
    if (overflow === !index.hidden) return;
    index.hidden = !overflow;
    if (!overflow) filter = "All";
    renderMembers();
  });
  observer.observe(scroll);
  observer.observe(grid);
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
  return root;
}

export function topicForm({ go, connections, filters, signal, setNavigationGuard }, topic) {
  const title = input("Huddle title", topic?.title ?? filters.query.trim());
  title.required = true;
  title.maxLength = maxTopicTitleLength;
  const date = input("Auto-archive", topic?.autoArchiveAt?.slice(0, 10), "date");
  date.id = "huddle-archive-date";
  const dateCalendar = icon("calendar");
  dateCalendar.classList.add("archive-date-calendar");
  const clearDate = tool("Clear archive date", "close", () => {
    date.value = "";
    updateDateField();
  });
  clearDate.classList.add("archive-date-clear");
  const datePlaceholder = el("span", "archive-date-placeholder", "Optional");
  datePlaceholder.ariaHidden = "true";
  const dateControl = el("div", "archive-date-control", date, datePlaceholder, dateCalendar, clearDate);
  const dateLabel = el("label", "", el("strong", "", "Archive date"));
  dateLabel.htmlFor = date.id;
  title.id = "huddle-title";
  const titleLabel = el("label", "", "Icon and title");
  titleLabel.htmlFor = title.id;

  const original = topic ? getConnectionIdsForTopicMemberIds(topic.memberIds, connections) : [];
  const selected = [...(topic ? original : filters.selected)];
  const initialSelected = new Set(topic ? selected : []);
  const fixed = topic ? getTopicMemberIdsWithoutConnections(topic.memberIds, connections) : [];
  const initialTitle = topic ? title.value : "";
  const initialDate = date.value;
  const initialIcon = topic?.icon || "";
  let glyph = initialIcon;
  let saved = false;
  const changed = () => !saved && (title.value !== initialTitle || date.value !== initialDate || glyph !== initialIcon ||
    selected.length !== initialSelected.size || selected.some((id) => !initialSelected.has(id)));
  const guard = () => changed() ? confirmDiscardChanges() : Promise.resolve(true);
  guard.hasChanges = changed;
  setNavigationGuard(guard);

  const members = memberPicker(connections, selected, updateActions, signal);
  const membersLabel = el("span", "field-label", "Members");
  membersLabel.id = "members-label";
  const picker = button("", () => pickIcon((name) => {
    glyph = name;
    picker.replaceChildren(icon(name || "shape"));
    updateActions();
  }, signal), null, "huddle-icon-picker");
  picker.setAttribute("aria-label", "Change huddle icon");
  picker.append(icon(glyph || "shape"));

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
    if (topic && selected.some((id) => !initialSelected.has(id)) &&
        !(await confirmDialog("Add members?", "New members can read the message history. Continue?"))) return;
    const data = {
      title: check.trimmedTitle,
      icon: glyph,
      autoArchiveAt: check.parsedAutoArchiveAt,
      memberIds: [...new Set([...selected, ...fixed])],
    };
    const result = topic ? await topics.updateTopic(topic.id, data) : await topics.createTopic(data);
    if (signal.aborted) return;
    saved = true;
    filters.selected = [];
    filters.query = "";
    go("/topics/" + result.id, true);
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
  updateActions();
  app.replaceChildren(
    header(topic ? topic.title : "New huddle", () => go(topic ? "/topics/" + topic.id : "/"), save),
    el("div", "stack huddle-settings",
      el("div", "huddle-fields-row",
        el("div", "huddle-field", titleLabel, el("div", "huddle-title-control", picker, title)),
        el("div", "huddle-field", dateLabel, dateControl),
      ),
      el("section", "huddle-field member-section",
        membersLabel,
        members,
        !connections.length ? button("Add network members", () => go("/network")) : null,
      ),
    ),
  );
}
