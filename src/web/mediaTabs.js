import { el } from "./ui.js";
import { releasePage } from "../features/messages/mediaSwipe.js";

export function mediaTabs(panel,pages,selectPage,onMotion,signal) {
  const count = pages.length;
  const indicator = el("span","media-indicator");
  const tabs = el("div","media-tabs");
  tabs.setAttribute("role","tablist");
  tabs.ariaLabel = "Media type";
  tabs.style.setProperty("--tab-count",count);
  const strip = el("div","media-strip");
  const viewport = el("div","media-viewport",strip);
  panel.append(tabs,viewport);
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let index = 0, width, gesture, slide, underline;
  const bound = page => Math.max(0,Math.min(count-1,page));
  const translate = percent => "translateX("+percent+"%)";
  function position(page) {
    strip.style.transform = translate(-100*page);
    indicator.style.transform = translate(100*bound(page));
  }

  // Read the in-flight position before taking over an interrupted animation.
  function stopSlide() {
    const offset = viewport.getBoundingClientRect().left - strip.getBoundingClientRect().left;
    if (slide) slide.onfinish = null;
    slide?.cancel();
    underline?.cancel();
    slide = underline = undefined;
    return offset;
  }
  function select(next,animate = true) {
    gesture = undefined;
    width = viewport.clientWidth;
    const from = width ? stopSlide()/width : index;
    const distance = Math.abs(next-from);
    index = next;
    const moving = animate && !reducedMotion.matches && width && distance*width >= 1;
    if (moving) onMotion(true);
    pages.forEach(({button,scroll},i) => {
      button.ariaSelected = String(i === index);
      button.tabIndex = i === index ? 0 : -1;
      scroll.inert = i !== index;
    });
    position(index);
    selectPage(pages[index].key);
    if (!moving) return onMotion(false);
    const timing = {duration:Math.min(360,150+120*distance),easing:"cubic-bezier(.22,.68,.32,1)"};
    slide = strip.animate([{transform:translate(-100*from)},{transform:strip.style.transform}],timing);
    underline = indicator.animate([
      {transform:translate(100*bound(from))},
      {transform:indicator.style.transform},
    ],timing);
    slide.onfinish = () => {
      slide = underline = undefined;
      onMotion(false);
    };
  }

  pages.forEach(({key,button,scroll},i) => {
    button.id = "media-tab-"+key;
    scroll.id = "media-page-"+key;
    button.setAttribute("role","tab");
    button.setAttribute("aria-controls",scroll.id);
    scroll.setAttribute("role","tabpanel");
    scroll.setAttribute("aria-labelledby",button.id);
    scroll.tabIndex = 0;
    button.onclick = () => select(i);
    button.onkeydown = event => {
      const next = {ArrowLeft:(i+count-1)%count,ArrowRight:(i+1)%count,Home:0,End:count-1}[event.key];
      if (next === undefined) return;
      event.preventDefault();
      pages[next].button.focus();
      select(next);
    };
    tabs.append(button);
    strip.append(scroll);
  });
  tabs.append(indicator);
  select(0,false);

  viewport.addEventListener("pointerdown",event => {
    if (!event.isPrimary || event.button !== 0) return;
    if (event.pointerType === "touch" && (event.clientX<20 || event.clientX>innerWidth-20)) return;
    width = viewport.clientWidth;
    if (!width) return;
    gesture = {id:event.pointerId,x:event.clientX,y:event.clientY,samples:[event]};
  });
  viewport.addEventListener("pointermove",event => {
    if (gesture?.id !== event.pointerId) return;
    const dx = gesture.x-event.clientX;
    if (!gesture.dragging) {
      const dy = Math.abs(gesture.y-event.clientY);
      if (Math.max(Math.abs(dx),dy)<8) return;
      if (Math.abs(dx)<=dy || document.querySelector("dialog[open]")) {
        gesture = undefined;
        return;
      }
      gesture.dragging = true;
      gesture.from = stopSlide();
      onMotion(true);
      gesture.start = Math.round(gesture.from/width);
      viewport.setPointerCapture(event.pointerId);
    }
    const offset = gesture.from+dx;
    const excess = offset-bound(offset/width)*width;
    position((offset-excess+excess*.25/(1+Math.abs(excess)/width))/width);
    gesture.samples.push(event);
    while (gesture.samples.length>1 && event.timeStamp-gesture.samples[0].timeStamp>100) gesture.samples.shift();
  });
  function release(event) {
    if (gesture?.id !== event.pointerId) return;
    const drag = gesture;
    gesture = undefined;
    if (!drag.dragging) return;
    if (event.type !== "pointerup") return select(index);
    const first = drag.samples[0];
    const elapsed = event.timeStamp-first.timeStamp;
    const speed = elapsed>0 && elapsed<=120 ? (first.clientX-event.clientX)/elapsed : 0;
    select(releasePage(drag.start,drag.from+drag.x-event.clientX,width,speed,count));
  }
  viewport.addEventListener("pointerup",release);
  viewport.addEventListener("pointercancel",release);
  viewport.addEventListener("lostpointercapture",event => {
    if (event.target === viewport) release(event);
  });
  viewport.addEventListener("pointerleave",event => {
    if (gesture?.id===event.pointerId && !gesture.dragging) gesture = undefined;
  });
  viewport.addEventListener("dragstart",event => { if (gesture) event.preventDefault(); });
  signal.addEventListener("abort",stopSlide,{once:true});
}
