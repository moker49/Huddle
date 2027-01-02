export function removeClosingSheets() {
  for (const sheet of document.querySelectorAll("dialog.bottom-sheet:not([open])")) sheet.remove();
}

// Let the browser handle scrolling and momentum whenever the content can
// move in the requested direction. Only take over at a scroll boundary.
function canScroll(target, sheet, down) {
  for (let node = target; node; node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight &&
        /auto|scroll/.test(getComputedStyle(node).overflowY) &&
        (down ? node.scrollTop > 0 : node.scrollTop + node.clientHeight < node.scrollHeight - 1)) return true;
    if (node === sheet) break;
  }
  return false;
}

export function prepareBottomSheet(sheet) {
  let gesture, suppressClick = false;
  function start(event, point) {
    suppressClick = false;
    if (!sheet.open || event.target.closest(".layer-grip")) return;
    const rect = sheet.getBoundingClientRect();
    if (point.clientY < rect.top || point.clientY > rect.bottom ||
        point.clientX < rect.left || point.clientX > rect.right) return;
    gesture = {x:point.clientX, y:point.clientY, target:event.target,
      samples:[{y:point.clientY, time:event.timeStamp}]};
  }
  function move(event, point) {
    if (!gesture) return;
    const dy = point.clientY - gesture.y;
    if (!gesture.dragging) {
      if (Math.abs(dy) < 6 && Math.abs(point.clientX - gesture.x) < 6) return;
      if (!event.cancelable || Math.abs(dy) <= Math.abs(point.clientX - gesture.x) ||
          canScroll(gesture.target, sheet, dy > 0)) {
        gesture = undefined;
        return;
      }
      if (event.pointerId !== undefined) sheet.setPointerCapture(event.pointerId);
      gesture.dragging = suppressClick = true;
      gesture.height = sheet.offsetHeight;
      // Pick up a sheet mid-animation without jumping to its resting position.
      gesture.offset = new DOMMatrixReadOnly(getComputedStyle(sheet).transform).m42;
      sheet.classList.add("dragging-sheet");
    }
    if (event.cancelable) event.preventDefault();
    const distance = gesture.offset + dy;
    // Increasing resistance limits upward travel to 32px.
    gesture.travel = distance < 0 ? 32 * distance / (96 - distance) : distance;
    sheet.style.setProperty("--sheet-y", gesture.travel + "px");
    sheet.style.setProperty("--sheet-dim", Math.max(0, Math.min(1, 1 - gesture.travel / gesture.height)));
    const samples = gesture.samples;
    samples.push({y:point.clientY, time:event.timeStamp});
    while (samples.length > 1 && samples[0].time < event.timeStamp - 100) samples.shift();
  }
  function finish(event, cancel = false) {
    const drag = gesture;
    gesture = undefined;
    if (!drag?.dragging) return;
    const first = drag.samples[0], last = drag.samples.at(-1);
    const velocity = (last.y - first.y) / Math.max(1, last.time - first.time);
    const flick = event.timeStamp - last.time < 80 && velocity > .7 && last.y - drag.y > 16;
    sheet.classList.remove("dragging-sheet");
    sheet.style.removeProperty("--sheet-y");
    sheet.style.removeProperty("--sheet-dim");
    if (!cancel && (drag.travel >= drag.height / 2 || flick)) sheet.close();
  }

  sheet.addEventListener("touchstart", event => {
    if (event.touches.length === 1) start(event, event.touches[0]);
    else finish(event, true);
  }, {passive:true});
  sheet.addEventListener("touchmove", event => move(event, event.touches[0]), {passive:false});
  sheet.addEventListener("touchend", event => finish(event));
  sheet.addEventListener("touchcancel", event => finish(event, true));
  sheet.addEventListener("pointerdown", event => {
    if (event.pointerType !== "touch" && event.button === 0) start(event, event);
  });
  sheet.addEventListener("pointermove", event => {
    if (event.pointerType !== "touch" && event.buttons === 1) move(event, event);
  });
  for (const type of ["pointerup","pointercancel","lostpointercapture"]) {
    sheet.addEventListener(type, event => {
      if (event.pointerType !== "touch") finish(event, type !== "pointerup");
    });
  }
  sheet.addEventListener("dragstart", event => event.preventDefault());
  sheet.addEventListener("click", event => {
    if (suppressClick && event.detail) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  // Native close restores focus immediately. Keep the top-layer surface
  // around only until its exit transition has finished.
  sheet.addEventListener("close", async event => {
    finish(event, true);
    const exit = sheet.getAnimations().find(animation => animation.transitionProperty === "transform");
    if (exit) await exit.finished.catch(() => {});
    if (!sheet.open) sheet.remove();
  });
}
