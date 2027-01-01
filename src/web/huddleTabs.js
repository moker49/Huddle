import { el } from "./ui.js";

export function huddleTabs(thread,chatPanel,onChange) {
  const bar = el("div","huddle-tabs");
  bar.setAttribute("role","tablist");
  bar.ariaLabel = "Huddle";
  const indicator = el("span","tab-indicator");
  indicator.ariaHidden = "true";
  const panels = {
    chat:chatPanel,
    participation:el("div","participation-panel"),
    media:el("div","media-panel"),
    pins:el("div","pinned-messages"),
  };
  const pages = el("div","huddle-pages",bar,...Object.values(panels));
  const tabs = {};
  let active;
  const visible = () => Object.keys(tabs).filter(key => !tabs[key].hidden);
  for (const [key,panel] of Object.entries(panels)) {
    const tab = tabs[key] = el("button","",key[0].toUpperCase()+key.slice(1));
    tab.id = "tab-"+key;
    tab.setAttribute("role","tab");
    panel.id = "panel-"+key;
    tab.setAttribute("aria-controls",panel.id);
    panel.setAttribute("role","tabpanel");
    panel.setAttribute("aria-labelledby",tab.id);
    tab.onclick = () => select(key);
    tab.onkeydown = event => {
      const keys = visible();
      const i = keys.indexOf(key);
      const next = {ArrowLeft:keys.at(i-1),ArrowRight:keys[(i+1)%keys.length],Home:keys[0],End:keys.at(-1)}[event.key];
      if (!next) return;
      event.preventDefault();
      select(next);
      tabs[next].focus();
    };
    bar.append(tab);
  }
  bar.append(indicator);
  function select(key) {
    if (!tabs[key] || tabs[key].hidden) key = "chat";
    const keys = visible();
    bar.style.setProperty("--tab-count",keys.length);
    indicator.style.transform = "translateX("+keys.indexOf(key)*100+"%)";
    if (key === active) return;
    active = key;
    bar.classList.remove("collapsed");
    for (const name of Object.keys(tabs)) {
      const selected = key === name;
      tabs[name].setAttribute("aria-selected",String(selected));
      tabs[name].tabIndex = selected ? 0 : -1;
      panels[name].inert = !selected;
    }
    onChange(key);
  }
  function update(tracking,key = active) {
    tabs.participation.hidden = !tracking;
    select(key);
  }

  // Overlay the thread so animating the tabs never changes its scroll height.
  let previous = 0, travel = 0;
  thread.addEventListener("scroll",() => {
    const top = Math.max(0,thread.scrollTop);
    const delta = top-previous;
    previous = top;
    if (active !== "chat") return;
    travel = travel*delta < 0 ? delta : travel+delta;
    if (top <= bar.offsetHeight || travel >= 12 || top+thread.clientHeight >= thread.scrollHeight-1)
      bar.classList.remove("collapsed");
    else if (travel <= -12 && !bar.querySelector(":focus-visible"))
      bar.classList.add("collapsed");
  },{passive:true});
  bar.onfocusin = () => bar.classList.remove("collapsed");

  // Leave horizontal scrollers, editors and long-press actions to their owners.
  let start;
  pages.addEventListener("touchstart",event => {
    start = undefined;
    if (event.touches.length !== 1 || event.target.closest("input,textarea,[contenteditable],.composer,.participation-filters,video,dialog")) return;
    for (let node=event.target; node && node!==pages; node=node.parentElement) {
      if (node.scrollWidth>node.clientWidth && /auto|scroll/.test(getComputedStyle(node).overflowX)) return;
    }
    const {clientX:x,clientY:y} = event.touches[0];
    if (x>20 && x<innerWidth-20) start = {x,y,time:event.timeStamp};
  },{passive:true});
  pages.addEventListener("touchmove",event => {
    if (start && (event.touches.length !== 1 || Math.abs(event.touches[0].clientY-start.y)>36)) start = undefined;
  },{passive:true});
  pages.addEventListener("touchend",event => {
    const origin = start;
    start = undefined;
    if (!origin || event.timeStamp-origin.time>450 || document.querySelector("dialog[open]")) return;
    const dx = event.changedTouches[0].clientX-origin.x;
    const dy = event.changedTouches[0].clientY-origin.y;
    if (Math.abs(dx)<Math.max(56,Math.abs(dy)*2)) return;
    const keys = visible();
    const next = keys[keys.indexOf(active)+(dx<0 ? 1 : -1)];
    if (next) select(next);
  },{passive:true});
  return {pages,panels,select,update,get active(){ return active; }};
}
