import { pager } from "./pager.js";
import { el } from "./ui.js";

export function huddleTabs(thread,chatPanel,signal,prepare,onChange,onMotion) {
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
  const strip = el("div","huddle-strip",...Object.values(panels));
  const viewport = el("div","huddle-pager",strip);
  const pages = el("div","huddle-pages",bar,viewport);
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
  let moving = false;
  const moveTo = pager(viewport,strip,indicator,index => select(visible()[index]),signal,value => {
    moving = value;
    onMotion(value);
    if (!moving) prepareNeighbors();
  });
  function select(key,animate = true) {
    if (!tabs[key] || tabs[key].hidden) key = "chat";
    const keys = visible();
    bar.style.setProperty("--tab-count",keys.length);
    const index = keys.indexOf(key);
    moveTo(index,keys.length,animate);
    if (key === active) return;
    active = key;
    bar.classList.remove("collapsed");
    for (const name of Object.keys(tabs)) {
      const selected = key === name;
      tabs[name].setAttribute("aria-selected",String(selected));
      tabs[name].tabIndex = selected ? 0 : -1;
      panels[name].inert = !selected;
    }
    prepare(key);
    onChange(key);
    prepareNeighbors();
  }
  let scheduled = false;
  function prepareNeighbors() {
    if (moving || scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      if (moving || signal.aborted) return;
      const keys = visible();
      const i = keys.indexOf(active);
      if (i > 0) prepare(keys[i-1]);
      if (i+1 < keys.length) prepare(keys[i+1]);
    });
  }
  function update(tracking,key = active) {
    if (active && tabs.participation.hidden === !tracking) return;
    tabs.participation.hidden = panels.participation.hidden = !tracking;
    select(key,false);
    prepareNeighbors();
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
  viewport.addEventListener("scroll",() => {
    if (viewport.scrollLeft > 0) bar.classList.remove("collapsed");
  },{passive:true});

  return {pages,panels,select,update,get active(){ return active; }};
}
