// Only native shells deliver IME images. Paste and the file picker stay separate.
const handlers = new WeakMap();
let channel, target;
export const nativePush = globalThis.navigator?.userAgent?.includes("HuddlePush/1");
const requests = new Map();
let connect;
const ready = new Promise(resolve => { connect = resolve; });

export function pushCommand(action, account) {
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      requests.delete(id);
      reject(Error("Android notifications timed out."));
    }, action === "enable" ? 120000 : 15000);
    requests.set(id, result => { clearTimeout(timer); requests.delete(id); resolve(result); });
    ready.then(() => {
      if (requests.has(id)) channel.postMessage(JSON.stringify({ id, action, account }));
    });
  });
}

export function syncVisibleTopic() {
  if (!nativePush || !channel) return;
  const topic = document.hidden ? "" : location.pathname.match(/^\/topics\/([a-z0-9]+(?:\/participation)?)$/)?.[1] || "";
  channel.postMessage(JSON.stringify({ action: "visible", topic }));
}

export function onKeyboardImage(field, handler) {
  handlers.set(field, handler);
}

function focus(field) {
  target = handlers.has(field) ? { field, id: crypto.randomUUID() } : null;
  channel?.postMessage(target?.id ?? "");
}

function receive(message) {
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

export function initNative(goHome, openTopic) {
  if (!navigator.userAgent.includes("HuddleAndroid/1") || window !== window.top) return;
  window.huddleBack = () => back(goHome);
  window.addEventListener("message", event => {
    if ((event.source && event.source !== window) || channel || event.data !== "huddle-native-v1" || !event.ports[0]) return;
    channel = event.ports[0];
    channel.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.type === "push") return requests.get(message.id)?.(message);
      if (message.type === "resume") return syncVisibleTopic();
      if (message.type === "openTopic" && /^[a-z0-9]+(?:\/participation)?$/.test(message.id)) return openTopic(message.id);
      receive(message);
    };
    connect();
    syncVisibleTopic();
    document.addEventListener("visibilitychange", syncVisibleTopic);
    focus(document.activeElement);
    document.addEventListener("focusin", event => focus(event.target));
    document.addEventListener("focusout", () => focus(null));
  });
}
