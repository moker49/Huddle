let currentTransition;

export async function transitionPage(direction, mount) {
  if (!direction || !document.startViewTransition || document.hidden ||
      matchMedia("(prefers-reduced-motion: reduce)").matches) return mount();

  // Only capture the screen swap. History, subscriptions and media can finish
  // independently without holding the old frame on screen.
  let result;
  const root = document.documentElement;
  root.dataset.navigation = direction;
  const transition = document.startViewTransition(() => { result = mount(); });
  currentTransition = transition;
  const cleanup = () => {
    if (currentTransition !== transition) return;
    currentTransition = undefined;
    delete root.dataset.navigation;
  };
  transition.finished.then(cleanup, cleanup);
  await transition.updateCallbackDone;
  return result;
}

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

export function revealMedia(item, container, image) {
  const outgoing = container.firstElementChild;
  // Detail can arrive mid-fade. Upgrade the incoming warm image in place
  // so both opacity curves keep their timing and no third layer is painted.
  if (outgoing && outgoing !== container.lastElementChild) {
    container.lastElementChild.src = image.src;
    return;
  }
  container.append(image);
  if (!outgoing) return;
  const opaque = item.type === "video" || (item.type === "photo" && /\.jpe?g$/i.test(item.original));
  if (!outgoing.naturalWidth || (!opaque && !globalThis.CSS?.supports("mix-blend-mode","plus-lighter"))) {
    outgoing.remove();
    return;
  }
  const fade = fadeIn(image);
  if (!fade) {
    outgoing.remove();
    return;
  }
  if (!opaque) {
    // Add complementary alpha weights inside an isolated, transparent stack.
    image.style.mixBlendMode = "plus-lighter";
    const {duration,easing} = fade.effect.getTiming();
    outgoing.animate([{opacity:1},{opacity:0}], {duration,easing,fill:"both"});
  }
  fade.onfinish = fade.oncancel = () => {
    outgoing.remove();
    image.style.mixBlendMode = "";
  };
}
