import { app, avatar, dismissOnBackdrop, el } from "./ui.js";
import { getConnectionDisplayName } from "../models/connectionDisplay.js";

// Each group has a stable position, even for answers with no votes or identical labels.
export function memberOverview(label, emptyText, title = "") {
  const sheet = el("dialog","bottom-sheet reaction-overview");
  sheet.ariaLabel = label;

  const heading = el("h2","",title);
  const counts = el("div","reaction-overview-summary");
  const list = el("div","reaction-overview-list");
  const handle = el("div","sheet-handle");
  handle.tabIndex = -1;
  handle.autofocus = true;
  sheet.append(handle);
  if (title) sheet.append(heading);
  sheet.append(counts,el("hr","reaction-overview-divider"),list);
  let selected = -1;
  let groups;
  function drawMembers() {
    list.replaceChildren();
    groups.forEach(({label,members},i) => {
      counts.children[i].setAttribute("aria-pressed",String(selected === i));
      if (selected !== -1 && selected !== i) return;
      for (const member of members) {
        list.append(el("div","row reaction-member",avatar(member),
          el("span","grow",getConnectionDisplayName(member)),el("span","reaction-member-label",label)));
      }
    });
    if (!list.childElementCount) list.append(el("p","center",emptyText));
  }
  sheet.updateGroups = (next, total) => {
    groups = next;
    if (title) heading.textContent = title + " · " + total;
    groups.forEach(({label,members,mine},i) => {
      let filter = counts.children[i];
      if (!filter) {
        filter = el("button","reaction-overview-total",el("span","",label),el("span",""));
        filter.onclick = () => {
          selected = selected === i ? -1 : i;
          drawMembers();
        };
        counts.append(filter);
      }
      filter.ariaLabel = label + ", " + members.length;
      filter.lastChild.textContent = members.length;
      filter.lastChild.classList.toggle("reaction-count-mine",mine);
    });
    drawMembers();
  };
  sheet.addEventListener("close",() => sheet.remove(),{once:true});
  dismissOnBackdrop(sheet);
  app.append(sheet);
  return sheet;
}
