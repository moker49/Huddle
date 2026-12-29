export function durationMs(variable) {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue(variable)) || 0;
}

export function fadeIn(element, duration = "--fade-duration") {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  return element.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: durationMs(duration), easing: "ease-out", fill: "backwards",
  });
}
