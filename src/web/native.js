// Only native shells deliver IME images. Paste and the file picker stay separate.
const handlers = new WeakMap();
let channel, target;

export function onKeyboardImage(field, handler) {
  handlers.set(field, handler);
}

function focus(field) {
  target = handlers.has(field) ? { field, id: crypto.randomUUID() } : null;
  channel?.postMessage(target?.id ?? "");
}

function receive(event) {
  const message = JSON.parse(event.data);
  if (message.type === "insets") {
    const root = document.documentElement;
    root.dataset.native = "android";
    for (const side of ["top", "bottom", "left", "right"]) {
      root.style.setProperty("--safe-" + side, message[side] + "px");
    }
    window.dispatchEvent(new Event("resize"));
    return;
  }
  if (message.type !== "image" || !target || message.target !== target.id ||
      target.field !== document.activeElement || !target.field.isConnected) return;
  const [header, payload] = message.data.split(",");
  const type = header.split(";")[0];
  if (!/^image\/(png|jpeg|webp|gif)$/.test(type)) return;
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  handlers.get(target.field)(new File([bytes], "sticker." + type.slice(6), { type }));
}

function back(goHome) {
  const dialog = Array.from(document.querySelectorAll("dialog[open]")).at(-1);
  if (dialog) {
    if (dialog.requestClose) dialog.requestClose();
    else if (dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
    return true;
  }
  const button = document.querySelector('.attachment-toggle[aria-expanded="true"]') ??
    document.querySelector('main header button[aria-label="Back"], main > header button[aria-label="Close"]');
  if (!button && location.pathname !== "/" && document.querySelector('main > header button[aria-label="Menu"]')) {
    goHome();
    return true;
  }
  button?.click();
  return !!button;
}

export function initNative(goHome) {
  if (!navigator.userAgent.includes("HuddleAndroid/1") || window !== window.top) return;
  window.huddleBack = () => back(goHome);
  window.addEventListener("message", event => {
    if ((event.source && event.source !== window) || channel || event.data !== "huddle-native-v1" || !event.ports[0]) return;
    channel = event.ports[0];
    channel.onmessage = receive;
    focus(document.activeElement);
    document.addEventListener("focusin", event => focus(event.target));
    document.addEventListener("focusout", () => focus(null));
  });
}
