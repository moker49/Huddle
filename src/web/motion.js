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

// Stacking two copies of translucent pixels increases their apparent opacity.
// Only overlap frames for formats known to be opaque.
export function revealMedia(item, image, previous) {
  if (!previous.length) return;
  const opaque = item.type === "video" || (item.type === "photo" && /\.jpe?g$/i.test(item.original));
  const removePrevious = () => previous.forEach(node => node.remove());
  const fade = opaque && fadeIn(image);
  if (fade) fade.onfinish = removePrevious;
  else removePrevious();
}
