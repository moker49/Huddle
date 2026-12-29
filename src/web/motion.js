export function durationMs(variable) {
  // Production CSS may shorten 300ms to .3s. Web Animations always takes milliseconds.
  const value = getComputedStyle(document.documentElement).getPropertyValue(variable).trim();
  const amount = parseFloat(value) || 0;
  return value.endsWith("s") && !value.endsWith("ms") ? amount * 1000 : amount;
}

export function fadeIn(element, duration = "--fade-duration") {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  return element.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: durationMs(duration), easing: "ease-out", fill: "backwards",
  });
}
