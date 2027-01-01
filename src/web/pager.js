// Velocity is in CSS pixels/ms, positive toward the next page.
export function releasePage(start,offset,width,velocity,count) {
  const distance = offset - start*width;
  const flick = Math.abs(distance) >= Math.min(32,width*.1) && Math.abs(velocity) >= .45;
  const target = flick
    ? start + (Math.sign(distance) === Math.sign(velocity) ? Math.sign(distance) : 0)
    : Math.round(offset/width);
  return Math.max(0,Math.min(count-1,target));
}

export function pager(viewport,indicator,select,signal) {
  let index = 0, count = 0, width = 0;
  let gesture, frame, settleTimer;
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

  // Suspend native snapping while driving the scroll position, then hand it
  // back to the browser for trackpads and other native scroll inputs.
  function moveTo(next,total,animate = true) {
    clearTimeout(settleTimer);
    cancelAnimationFrame(frame);
    frame = undefined;
    gesture = undefined;
    count = total;
    index = next;
    width = viewport.clientWidth;
    if (!width) return;
    const from = viewport.scrollLeft - (parseFloat(viewport.style.translate) || 0);
    const to = index*width;
    const distance = Math.abs(to-from);
    function finish() {
      frame = undefined;
      position(to);
      viewport.classList.remove("paging");
    }
    if (!animate || reducedMotion.matches || distance < 1) return finish();
    viewport.classList.add("paging");
    const start = performance.now();
    const duration = Math.min(360,150+120*distance/width);
    function tick(now) {
      const t = Math.max(0,(now-start)/duration);
      if (t >= 1) return finish();
      position(to+(from-to)*(1-t)**3);
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
  }

  function settle() {
    if (!width || frame || gesture?.dragging) return;
    const page = Math.round(viewport.scrollLeft/width);
    if (page !== index && Math.abs(page*width-viewport.scrollLeft)<1) select(page);
  }
  viewport.addEventListener("scroll",() => {
    if (!width || frame || gesture?.dragging) return;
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
      cancelAnimationFrame(frame);
      frame = undefined;
      gesture.dragging = true;
      gesture.from = viewport.scrollLeft;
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
    cancelAnimationFrame(frame);
    clearTimeout(settleTimer);
  },{once:true});
  return moveTo;
}
