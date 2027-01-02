import { prepareBottomSheet } from "./bottomSheet.js";
import { copyText } from "./clipboard.js";
import { isTopicArchived } from "../features/topics/topicArchive.js";
import { topicService } from "../services/topicService.js";
import { getConnectionMemberAliases } from "../models/connectionAliases.js";
import { getMemberAvatarColor, getMemberInitial } from "../features/connections/memberAvatar.js";
import { getConnectionDisplayName } from "../models/connectionDisplay.js";

export const app = document.querySelector("#app");
const errorBox = document.querySelector("#error");
export function report(error) {
  errorBox.hidden = !error;
  errorBox.textContent = error?.message || String(error || "");
}
errorBox.onclick = () => report();

export function el(tag, className, ...children) {
  const node = document.createElement(tag);
  node.className = className;
  node.append(...children.filter((child) => child != null));
  return node;
}

let activeToast;
export function toast(message) {
  activeToast?.remove();
  const notice = el("div", "toast");
  notice.setAttribute("role", "status");
  const host = document.querySelector("dialog[open]") || document.body;
  host.append(notice);
  notice.textContent = message;
  activeToast = notice;
  setTimeout(() => notice.remove(), 4000);
}

export function icon(name) {
  const glyph = el("span", "symbol");
  glyph.dataset.symbol = name;
  glyph.ariaHidden = "true";
  return glyph;
}

let iconStyles;
export function huddleIcon(name) {
  iconStyles ??= import("@mdi/font/css/materialdesignicons.min.css").catch(error => {
    iconStyles = undefined;
    report(error);
  });
  const glyph = el("span", "mdi mdi-" + name);
  glyph.ariaHidden = "true";
  return glyph;
}

export function button(label, action, glyph, style = "") {
  const btn = el("button", style, typeof glyph === "string" ? icon(glyph) : glyph, label);
  btn.type = "button";
  btn.onclick = () => runAction(btn, action);
  return btn;
}

async function runAction(btn, action) {
  report();
  btn.disabled = true;
  try {
    await action();
  } catch (error) {
    report(error);
  } finally {
    btn.disabled = false;
  }
}

export function tool(label, glyph, action) {
  const btn = button("", action, glyph, "tool");
  btn.title = btn.ariaLabel = label;
  return btn;
}

export function input(placeholder, value = "", type = "text") {
  const field = el("input", "");
  Object.assign(field, { placeholder, value, type, ariaLabel: placeholder });
  return field;
}

let fieldId = 0;
export function labeledField(label, control, options = {}) {
  const labelNode = el(options.group ? "span" : "label", "field-label", label);
  if (options.group) {
    labelNode.id = options.labelId || "field-label-" + ++fieldId;
    control.setAttribute("aria-labelledby", labelNode.id);
  } else {
    const target = options.target || control;
    target.id ||= "field-" + ++fieldId;
    labelNode.htmlFor = target.id;
  }
  return el("div", "field" + (options.className ? " " + options.className : ""), labelNode, control);
}

export function clearable(field) {
  const clear = tool("Clear " + (field.ariaLabel || "text"), "close_small", () => {
    field.value = "";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  clear.classList.add("field-clear");
  clear.addEventListener("pointerdown", (event) => {
    if (document.activeElement === field) event.preventDefault();
  });
  return el("div", "clearable-field", field, clear);
}

export function form(label, submit, ...fields) {
  const save = el("button", "primary", label);
  const node = el("form", "stack", ...fields, save);
  save.type = "submit";
  node.onsubmit = (event) => {
    event.preventDefault();
    if (!save.disabled) runAction(save, submit);
  };
  return node;
}

export function header(title, back, ...actions) {
  return el(
    "header",
    "app-bar",
    typeof back === "function" ? tool("Back", "arrow_back", back) : back,
    el("h1", "", title),
    ...actions,
  );
}

export function avatar(person) {
  const name = getConnectionDisplayName(person);
  const node = el("span", "avatar", getMemberInitial(name));
  node.ariaHidden = "true";
  node.style.backgroundColor = getMemberAvatarColor(name);
  if (person.avatarUrl?.startsWith("https://")) {
    const photo = el("img", "");
    photo.alt = "";
    photo.src = person.avatarUrl;
    photo.referrerPolicy = "no-referrer";
    photo.onerror = () => photo.remove();
    node.append(photo);
  }
  return node;
}

export function dismissOnBackdrop(dialog, dismiss = () => dialog.close()) {
  if (dialog.classList.contains("bottom-sheet")) prepareBottomSheet(dialog);
  let startedOutside = false;
  function outside(event) {
    const box = dialog.getBoundingClientRect();
    return event.target === dialog && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom);
  }
  dialog.addEventListener("pointerdown", (event) => { startedOutside = outside(event); });
  dialog.addEventListener("pointercancel", () => { startedOutside = false; });
  dialog.addEventListener("click", (event) => {
    if (startedOutside && outside(event)) dismiss();
    startedOutside = false;
  });
}

export function showDialog(title, ...children) {
  const dialog = el("dialog", "app-dialog", el("h2", "", title), ...children);
  dialog.setAttribute("aria-label", title);
  if (!dialog.querySelector(".dialog-actions")) {
    dialog.append(el("div", "dialog-actions", button("Close", () => dialog.close())));
  }
  app.append(dialog);
  dismissOnBackdrop(dialog);
  dialog.onclose = () => dialog.remove();
  dialog.showModal();
  return dialog;
}

export function confirmDiscardChanges() {
  return confirmDialog("Discard changes?", "Your unsaved changes will be lost.", "Discard", "Keep editing");
}

export function confirmDialog(title, message, confirmLabel = "Continue", cancelLabel = "Cancel") {
  return new Promise((resolve) => {
    let result = false;
    let dialog;
    dialog = showDialog(
      title,
      el("p", "", message),
      el("div", "dialog-actions",
        button(cancelLabel, () => dialog.close()),
        button(confirmLabel, () => { result = true; dialog.close(); }),
      ),
    );
    dialog.addEventListener("close", () => resolve(result), { once: true });
  });
}

export function autoGrowTextarea(field,dialog) {
  field.classList.add("auto-grow");
  field.rows = 1;
  if (!CSS.supports("field-sizing","content")) {
    const resize = () => {
      field.style.height = "auto";
      field.style.height = field.scrollHeight + "px";
    };
    field.oninput = resize;
    let width;
    const observer = new ResizeObserver(entries => {
      if (entries[0].contentRect.width !== width) {
        width = entries[0].contentRect.width;
        resize();
      }
    });
    observer.observe(field);
    dialog.addEventListener("close",() => observer.disconnect(),{once:true});
  }
}

export function editTextDialog(title, value, {maxLength,autoGrow} = {}) {
  return new Promise((resolve) => {
    let result = null;
    const field = el("textarea", "");
    field.value = value;
    if (!autoGrow) field.rows = 4;
    if (maxLength) field.maxLength = maxLength;
    field.setAttribute("aria-label", title);
    let dialog;
    dialog = showDialog(title, field, el("div", "dialog-actions",
      button("Cancel", () => dialog.close()),
      button("Save", () => { result = field.value; dialog.close(); }),
    ));
    if (autoGrow) autoGrowTextarea(field,dialog);
    dialog.addEventListener("close", () => resolve(result), { once: true });
    field.focus();
  });
}

export function huddleBadge(topic, archived) {
  return el("span", archived ? "badge archived-icon" : "badge",
    topic.icon ? huddleIcon(topic.icon) : topic.title[0].toUpperCase());
}

export function unreadBadge(count) {
  const badge = el("span", "count", String(count));
  badge.ariaLabel = count + (count === 1 ? " unread message" : " unread messages");
  return badge;
}

export async function personCard(person, go) {
  const name = getConnectionDisplayName(person);
  const identity = el("div", "member-identity", avatar(person), el("h2", "", name));
  const count = el("span", "shared-count");
  const heading = el("h3", "shared-heading", "Shared huddles", count);
  const list = el("div", "shared-huddles huddle-group");
  const sheet = el("dialog", "bottom-sheet member-profile",
    el("div", "sheet-handle"), identity, heading, list);
  sheet.ariaLabel = name;
  if (person.phoneNumber) {
    const number = el("span", "", person.phoneNumber);
    number.ariaLive = "polite";
    let timer;
    const copy = tool("Copy phone number", "content_copy", async () => {
      const copied = await copyText(person.phoneNumber, sheet);
      clearTimeout(timer);
      number.textContent = copied ? "Copied" : "Couldn’t copy";
      timer = setTimeout(() => { number.textContent = person.phoneNumber; }, 1500);
    });
    identity.append(el("div", "member-phone", number, copy));
  }
  dismissOnBackdrop(sheet);
  app.append(sheet);
  sheet.showModal();

  const aliases = getConnectionMemberAliases(person);
  let topics;
  try {
    topics = await topicService.listTopics();
  } catch {
    list.append(el("p", "center", "Couldn’t load shared huddles."));
    return;
  }
  if (!sheet.open) return;
  const shared = topics.filter(t => aliases.some(id => t.memberIds.includes(id)));
  count.textContent = String(shared.length);
  if (!shared.length) list.append(el("p", "center", "No shared huddles yet"));
  // Preserve the home list's pinned and recent order within each category.
  for (const archived of [false, true]) {
    for (const topic of shared) {
      if (isTopicArchived(topic.autoArchiveAt) !== archived) continue;
      const row = button("", () => {
        sheet.close();
        return go("/topics/" + topic.id);
      }, null, "item sheet-action");
      row.append(huddleBadge(topic, archived), el("span", "grow huddle-title-line", topic.title));
      if (topic.unreadCount) row.append(unreadBadge(topic.unreadCount));
      list.append(row);
    }
  }
}
