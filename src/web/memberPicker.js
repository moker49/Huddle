import { getConnectionDisplayName } from "../models/connectionDisplay.js";
import { compareParticipation } from "../features/topics/participation.js";
import { avatar, button, el, report, tool } from "./ui.js";

export function memberPicker(connections, { selected = [], updateActions, signal, onOpen, answers, invitations }) {
  const people = [...connections];
  const samples = new Set();
  if (!onOpen && new URLSearchParams(location.search).get("debug") === "true") {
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
  if (onOpen) root.setAttribute("aria-label", "My Network");
  else root.setAttribute("aria-labelledby", "members-label");
  const originals = new Map();
  const keys = ["All", ...new Set(people.map(initial))];
  let filter = "All";
  const empty = el("p", "center", "No members selected");
  scroll.append(empty);
  const check = tool("Selected members", "check", () => applyFilter("Selected"));
  if (!onOpen) {
    keys.unshift("Selected");
    index.append(check);
  }
  for (const key of keys.slice(onOpen ? 0 : 1)) {
    index.append(button(el("span", "", key), () => applyFilter(key)));
  }
  index.hidden = true;
  function chipFor(person) {
    const chip = button("", () => {
      if (onOpen) return onOpen(person);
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
    if (!onOpen) chip.setAttribute("aria-pressed", String(chosen.has(person)));
    chip.onmousedown = event => event.preventDefault();
    chip.append(avatar(person), el("span", "member-grid-name", name(person)));
    return chip;
  }
  for (const person of people) {
    const chip = chipFor(person);
    originals.set(person, chip);
    grid.append(chip);
  }
  if (invitations) {
    const candidates = people.filter(person => !chosen.has(person));
    for (const person of candidates) originals.get(person).disabled = true;
    invitations.then(options => {
      if (signal.aborted) return;
      for (const person of candidates) {
        const chip = originals.get(person);
        const status = options[person.id];
        chip.disabled = status === "pending" || status === "unavailable";
        if (!status) continue;
        const label = status === "pending" ? "Invited" : status === "invite" ? "Invite back" : "Can’t invite";
        chip.append(el("small","member-invite",label));
      }
    }).catch(error => { if (!signal.aborted) report(error); });
  }
  function renderMembers() {
    if (answers && filter === "Selected") {
      const sorted = [...chosen].sort((a,b) => compareParticipation(answers,a,b));
      sorted.forEach((person,i) => { originals.get(person).style.order = i; });
    }
    for (const [person, chip] of originals) {
      if (answers && filter !== "Selected") chip.style.order = "";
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
