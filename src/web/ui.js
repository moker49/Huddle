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
  dialog.onclose = () => dialog.remove();
  dialog.showModal();
  return dialog;
}

export async function personCard(person, go) {
  const card = showDialog(
    getConnectionDisplayName(person),
    el("p", "row", avatar(person), [person.tag, person.phoneNumber].filter(Boolean).join(" · ")),
  );
  const aliases = getConnectionMemberAliases(person);
  const shared = (await topicService.listTopics()).filter((t) =>
    aliases.some((a) => t.memberIds.includes(a)),
  );
  card.append(el("h2", "", "Shared huddles"));
  if (!shared.length) card.append(el("p", "", "No shared huddles yet"));
  for (const t of shared) card.append(button(t.title, () => go("/topics/" + t.id), "forum"));
}
