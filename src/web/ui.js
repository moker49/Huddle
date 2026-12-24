import { topicService } from "../services/topicService.js";
import { getConnectionMemberAliases } from "../models/connectionAliases.js";
import "@mdi/font/css/materialdesignicons.min.css";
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

export function icon(name) {
  const glyph = el("span", "mdi mdi-" + name);
  glyph.ariaHidden = "true";
  return glyph;
}

export function button(label, action, glyph, style = "") {
  const btn = el("button", style, glyph && icon(glyph), label);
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
  const clear = tool("Clear " + (field.ariaLabel || "text"), "close", () => {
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
    "row",
    back && tool("Back", "arrow-left", back),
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
  const dialog = el(
    "dialog",
    "",
    header(
      title,
      null,
      tool("Close", "close", () => dialog.close()),
    ),
    ...children,
  );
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
      el("div", "row dialog-actions",
        button(cancelLabel, () => dialog.close()),
        button(confirmLabel, () => { result = true; dialog.close(); }, null, "primary"),
      ),
    );
    dialog.addEventListener("close", () => resolve(result), { once: true });
  });
}

export function editTextDialog(title, value) {
  return new Promise((resolve) => {
    let result = null;
    const field = el("textarea", "");
    field.value = value;
    field.rows = 4;
    field.setAttribute("aria-label", title);
    let dialog;
    dialog = showDialog(title, field, el("div", "row dialog-actions",
      button("Cancel", () => dialog.close()),
      button("Save", () => { result = field.value; dialog.close(); }, null, "primary"),
    ));
    dialog.addEventListener("close", () => resolve(result), { once: true });
    field.focus();
  });
}

export async function personCard(person, go) {
  const card = showDialog(
    getConnectionDisplayName(person),
    el("p", "row", avatar(person), person.phoneNumber || ""),
  );
  const aliases = getConnectionMemberAliases(person);
  const shared = (await topicService.listTopics()).filter((t) =>
    aliases.some((a) => t.memberIds.includes(a)),
  );
  card.append(el("h2", "", "Shared huddles"));
  if (!shared.length) card.append(el("p", "", "No shared huddles yet"));
  for (const t of shared) card.append(button(t.title, () => go("/topics/" + t.id), "forum"));
}
