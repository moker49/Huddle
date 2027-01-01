// Velocity is in CSS pixels/ms, positive toward the next page.
export function releasePage(start,offset,width,velocity,count) {
  const distance = offset - start*width;
  const flick = Math.abs(distance) >= Math.min(32,width*.1) && Math.abs(velocity) >= .45;
  const target = flick
    ? start + (Math.sign(distance) === Math.sign(velocity) ? Math.sign(distance) : 0)
    : Math.round(offset/width);
  return Math.max(0,Math.min(count-1,target));
}

export function pager(viewport,strip,indicator,select,signal,onMotion) {
  let index = 0, count = 0, width = 0;
  let gesture, slide, underline, settleTimer;
  let moving = false;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  function indicate(offset) {
    indicator.style.transform = "translateX(" + 100*offset/width + "%)";
  }
  function bound(offset) {
    return Math.max(0,Math.min((count-1)*width,offset));
  }
  function position(offset) {
    const bounded = bound(offset);
    viewport.scrollLeft = bounded;
    viewport.style.translate = bounded === offset ? "" : (bounded-offset)+"px";
    indicate(bounded);
  }

  function motion(value) {
    if (value === moving) return;
    moving = value;
    onMotion(value);
  }

  // An interrupted slide must pick up at the visible position, even though
  // the native scroll container is already at the destination.
  function stopSlide() {
    const offset = slide
      ? viewport.getBoundingClientRect().left - strip.getBoundingClientRect().left
      : viewport.scrollLeft - (parseFloat(viewport.style.translate) || 0);
    if (slide) {
      slide.onfinish = null;
      slide.cancel();
      underline.cancel();
      slide = underline = undefined;
    }
    return offset;
  }
  function moveTo(next,total,animate = true) {
    clearTimeout(settleTimer);
    gesture = undefined;
    count = total;
    index = next;
    width = viewport.clientWidth;
    const from = stopSlide();
    const to = index*width;
    const distance = Math.abs(to-from);
    function finish() {
      if (slide && Math.abs(viewport.scrollLeft-to)>1) position(to);
      slide = underline = undefined;
      viewport.classList.remove("paging");
      motion(false);
    }
    if (!width) return finish();
    viewport.classList.add("paging");
    position(to);
    if (!animate || reducedMotion.matches || distance < 1) return finish();

    // Commit scrollLeft once. The browser can animate both transforms without
    // waiting on JS, layout or a scroll event for every frame.
    motion(true);
    const timing = {duration:Math.min(360,150+120*distance/width),easing:"cubic-bezier(.22,.68,.32,1)"};
    slide = strip.animate([{transform:"translateX("+(to-from)+"px)"},{transform:"translateX(0)"}],timing);
    underline = indicator.animate([
      {transform:"translateX("+100*bound(from)/width+"%)"},
      {transform:indicator.style.transform},
    ],timing);
    slide.onfinish = finish;
  }

  function settle() {
    if (!width || slide || gesture?.dragging) return;
    const page = Math.round(viewport.scrollLeft/width);
    if (Math.abs(page*width-viewport.scrollLeft)>1) return;
    if (page !== index) select(page);
    else motion(false);
  }
  viewport.addEventListener("scroll",() => {
    if (!width || slide || gesture?.dragging) return;
    if (Math.abs(viewport.scrollLeft-index*width)>1) motion(true);
    indicate(viewport.scrollLeft);
    clearTimeout(settleTimer);
    settleTimer = setTimeout(settle,120);
  },{passive:true});
  viewport.addEventListener("scrollend",settle);

  viewport.addEventListener("pointerdown",event => {
    if (!event.isPrimary || event.button !== 0 || !width ||
        event.target.closest("input,textarea,[contenteditable],.composer,.participation-filters,video,dialog")) return;
    if (event.pointerType === "touch" && (event.clientX<20 || event.clientX>innerWidth-20)) return;
    for (let node=event.target; node && node!==viewport; node=node.parentElement) {
      if (node.scrollWidth>node.clientWidth && /auto|scroll/.test(getComputedStyle(node).overflowX)) return;
    }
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
      motion(true);
      gesture.start = Math.round(gesture.from/width);
      viewport.classList.add("paging");
      viewport.setPointerCapture(event.pointerId);
    }
    const offset = gesture.from+dx;
    const excess = offset-bound(offset);
    position(offset-excess+excess*.25/(1+Math.abs(excess)/width));
    gesture.samples.push(event);
    while (gesture.samples.length>1 && event.timeStamp-gesture.samples[0].timeStamp>100) gesture.samples.shift();
  });
  function release(event) {
    if (gesture?.id !== event.pointerId) return;
    const drag = gesture;
    gesture = undefined;
    if (!drag.dragging) return;
    if (event.type !== "pointerup") return moveTo(index,count);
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
  const observer = new ResizeObserver(() => {
    if (count && viewport.clientWidth !== width) moveTo(index,count,false);
  });
  observer.observe(viewport);
  signal.addEventListener("abort",() => {
    observer.disconnect();
    stopSlide();
    clearTimeout(settleTimer);
  },{once:true});
  return moveTo;
}
