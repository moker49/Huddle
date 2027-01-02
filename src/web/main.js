import { initNative, nativePush, pushCommand, syncVisibleTopic } from "./native.js";
import { userService } from "../services/userService.js";
import { topicService } from "../services/topicService.js";
import { messageService, chatPageSize } from "../services/messageService.js";
import { watchContacts } from "./contacts.js";
import { connectionService } from "../services/connectionService.js";
import { pb, request, sendWithTimeout } from "../services/pocketbase.js";
import { clearInvitation, signIn } from "./auth.js";
import { hasCompleteLocalIdentity } from "../features/users/identity.js";
import {
  getReloadRouteRecovery,
  lastHuddleRouteStorageKey,
} from "../features/app/routeRecovery.js";
import { transitionPage } from "./motion.js";
import { removeClosingSheets } from "./bottomSheet.js";
import { app, button, el, report, tool } from "./ui.js";
import { profile, network, notifications, openDrawer } from "./profile.js";
import { home, abandoned, topicForm } from "./topics.js";
import { disableNotifications, notificationState } from "../services/notifications.js";
import { startUnreadBadge, stopUnreadBadge } from "../services/unreadBadge.js";
import { promptForNotifications } from "./notificationPrompt.js";

// Safari can allow page pinch gestures even with a fixed viewport.
document.addEventListener("gesturestart", event => event.preventDefault(), { passive: false });
document.addEventListener("touchmove", event => {
  if (event.touches.length > 1 && event.cancelable) event.preventDefault();
}, { passive: false });

const loadChat = () => import("./chat.js");
let session;
let route;
let mountedHuddle;
let navigationGuard;
let currentIndex = window.navigation?.currentEntry?.index;
let currentState = history.state;
let currentUrl = location.pathname + location.search + location.hash;
let filters = { query: "", selected: [] };

// Keep one browser entry for the entire chain of linked huddles.
let linkedFrom;
function openLinkedHuddle(id) {
  const path = "/topics/" + id;
  if (!linkedFrom) history.replaceState({ linkOrigin: true }, "", currentUrl);
  history[linkedFrom ? "replaceState" : "pushState"]({ linkedFrom: currentUrl }, "", path);
  return render("forward");
}

async function go(path, replace = false) {
  if (navigationGuard && !(await navigationGuard())) return;
  const editor = path === "/profile" || path === "/topics/new" || /^\/topics\/[^/]+\/settings$/.test(path);
  const child = mountedHuddle && currentUrl === "/topics/" + mountedHuddle.id && path.startsWith(currentUrl + "/");
  const state = child ? { huddleChild: true } : editor ? { editor: true } : {};
  history[replace ? "replaceState" : "pushState"](replace ? {} : state, "", path);
  const returning = path === "/" || currentUrl.startsWith(path + "/");
  return render(returning ? "back" : "forward");
}

async function render(direction) {
  currentIndex = window.navigation?.currentEntry?.index;
  const previousPath = new URL(currentUrl, location.origin).pathname;
  currentState = history.state;
  linkedFrom = currentState?.linkedFrom;
  const path = location.pathname;
  if (path === previousPath || !app.firstElementChild || !session) direction = undefined;
  const creating = path === "/topics/new";
  const match = !creating && path.match(/^\/topics\/([^/]+)(\/settings|\/participation|\/media|\/pins)?$/);
  const reuse = session && match && mountedHuddle?.id === match[1] && mountedHuddle.account === session.id && !route.signal.aborted;
  if (!reuse) {
    mountedHuddle = undefined;
    route?.abort();
    route = new AbortController();
  }
  const { signal } = route;
  currentUrl = location.pathname + location.search + location.hash;
  const navigate = mount => transitionPage(direction, () => {
    if (signal.aborted || location.pathname !== path) return;
    // The outgoing snapshot owns the sheet. Keep it out of the new page.
    removeClosingSheets();
    return mount();
  });
  syncVisibleTopic();
  report();
  try {
    if (!session) return signIn();
    if (reuse) {
      sessionStorage.setItem(lastHuddleRouteStorageKey, path);
      const screen = match[2]?.slice(1) || "chat";
      let connections;
      if (screen === "settings") {
        try {
          connections = mountedHuddle.contacts.current ?? await connectionService.listConnections();
        } catch (error) {
          if (!signal.aborted && location.pathname === path) {
            history.back();
            report(error);
          }
          return;
        }
      }
      return await navigate(() => mountedHuddle.show(screen, connections));
    }
    const openingChat = match && match[2] !== "/settings";
    const contacts = (openingChat || path === "/" || path === "/network") && watchContacts(signal);
    // Start history immediately without holding up the composer.
    const firstPage = openingChat && messageService.listMessagePage(match[1], { limit: chatPageSize })
      .catch(error => ({ error }));
    const [user, connections, huddles, topic, chatModule] = await Promise.all([
      userService.getUser(),
      (creating || match?.[2] === "/settings") && connectionService.listConnections(),
      path === "/" && topicService.listTopics(),
      match && topicService.getTopic(match[1]),
      openingChat && loadChat(),
    ]);
    if (signal.aborted) return;
    if (!hasCompleteLocalIdentity(user) && path !== "/profile") return go("/profile", true);
    if (path === "/auth") return go("/", true);
    if (path.startsWith("/topics/")) sessionStorage.setItem(lastHuddleRouteStorageKey, path);
    else sessionStorage.removeItem(lastHuddleRouteStorageKey);

    const setNavigationGuard = (guard, lifetime = signal) => {
      navigationGuard = guard;
      lifetime.addEventListener("abort", () => { if (navigationGuard === guard) navigationGuard = undefined; }, { once: true });
    };
    function menuButton() {
      const menu = tool("Menu","menu",() => openDrawer({go,signOut,signal,path,menu}));
      if (path === "/abandoned-huddles") return menu;
      let version = 0, unseen = [];
      async function refresh() {
        if (signal.aborted || document.hidden) return;
        const token = ++version;
        const result = await request("invitation-badge",{}, {prefetch:true});
        if (signal.aborted || token !== version) return;
        unseen = result.unseen;
        const unread = unseen.length > 0;
        menu.classList.toggle("invitation-dot",unread);
        menu.ariaDescription = unread ? "New huddle invitations" : "";
        document.querySelector(".nav-drawer .abandoned-link")?.classList.toggle("invitation-dot",unread);
      }
      const update = () => refresh().catch(() => {});
      document.addEventListener("visibilitychange",update,{signal});
      window.addEventListener("online",update,{signal});
      update();
      pb.collection("memberships").subscribe("*",event => {
        if (event.record.status === "left" || unseen.includes(event.record.topic)) update();
      }).then(stop => signal.aborted ? stop() : signal.addEventListener("abort",stop,{once:true})).catch(() => {});
      return menu;
    }
    // Pop in-app editors so Back does not reopen them. Direct links need a fallback.
    const closeEditor = () => history.state?.editor || history.state?.huddleChild ? history.back() : go(topic ? "/topics/" + topic.id : "/", true);
    const ctx = { user, go, signal, filters, menuButton, closeEditor, setNavigationGuard };
    return await navigate(() => {
      if (path === "/profile") return profile(ctx);
      if (path === "/notifications") return notifications(ctx);
      if (path === "/network") return network({ ...ctx, contacts });
      if (path === "/abandoned-huddles") return abandoned(ctx);
      if (path === "/") return home({ ...ctx, contacts, huddles, loadChat });
      ctx.connections = connections;
      if (creating) return topicForm(ctx);
      if (!match) return go("/", true);
      if (!topic) throw Error("This huddle is no longer available.");
      if (!openingChat) return topicForm(ctx, topic);
      function registerDestination(show) {
        if (!signal.aborted) mountedHuddle = { show, contacts, id: topic.id, account: session.id };
      }
      const closeDestination = () => history.state?.huddleChild ? history.back() : go("/topics/" + topic.id, true);
      return chatModule.chat({ ...ctx, contacts, firstPage, initialScreen: match[2]?.slice(1) || "chat",
        registerDestination, closeDestination, openLinkedHuddle, back: () => linkedFrom ? history.back() : go("/", !!history.state?.linkOrigin) }, topic);
    });
  } catch (error) {
    if (signal.aborted) return;
    route.abort();
    report(error);
    app.replaceChildren(
      el(
        "section",
        "stack error-actions",
        button("Retry", () => location.reload()),
        button("Huddles", () => go("/")),
        button("Sign Out", signOut),
      ),
    );
  }
}

async function signOut() {
  try { if (nativePush || 'serviceWorker' in navigator) await disableNotifications(); }
  catch { report(Error("Could not disable notifications. Try again before signing out.")); return; }
  pb.authStore.clear();
}

function setSession() {
  const next = pb.authStore.isValid ? pb.authStore.record : null;
  if (session !== undefined && session?.id === next?.id) return;
  session = next;
  if (next) {
    startUnreadBadge();
    notificationState().catch(() => {});
  }
  else {
    stopUnreadBadge();
    if (nativePush) pushCommand("state", "").catch(() => {});
  }
  if (next) clearInvitation();
  filters = { query: "", selected: [] };
  messageService.setAccountScope(next?.id ?? null);
  if (!next) {
    // Once signed out, an unsaved profile cannot keep the account screen open.
    navigationGuard = undefined;
    sessionStorage.removeItem(lastHuddleRouteStorageKey);
    if (location.pathname !== "/auth") return go("/auth", true);
  }
  const accountId = next?.id;
  render().then(() => {
    if (accountId && session?.id === accountId) {
      const currentRoute = route;
      promptForNotifications(accountId, () => session?.id === accountId && route === currentRoute && !currentRoute?.signal.aborted);
    }
  });
}

if (performance.getEntriesByType("navigation")[0]?.type === "reload") {
  const saved = getReloadRouteRecovery({
    currentPath: location.pathname,
    lastHuddleRoute: sessionStorage.getItem(lastHuddleRouteStorageKey),
  });
  if (saved) history.replaceState({}, "", saved);
}
window.onpopstate = async () => {
  if (linkedFrom && history.state?.linkOrigin) history.replaceState({ linkOrigin: true }, "", linkedFrom);
  if (!navigationGuard || !navigationGuard.hasChanges()) {
    return render(window.navigation?.currentEntry?.index > currentIndex ? "forward" : "back");
  }
  // Keep the editor entry intact while asking. On discard, return to the
  // actual destination entry so its linked-chat state and Back history survive.
  history.pushState(currentState, "", currentUrl);
  const guard = navigationGuard;
  if (!(await guard()) || guard !== navigationGuard) return;
  navigationGuard = undefined;
  history.back();
};
initNative(() => go("/", true), id => go("/topics/" + id));
pb.authStore.onChange(setSession);
setSession();
if (pb.authStore.isValid) {
  // Render with the current token. Ignore a late renewal after sign-out or account changes.
  const token = pb.authStore.token;
  sendWithTimeout("/api/collections/users/auth-refresh", { method: "POST" })
    .then(result => {
      if (token === pb.authStore.token) pb.authStore.save(result.token, result.record);
    }).catch(error => {
      if (token === pb.authStore.token && (error.status === 401 || error.status === 403)) pb.authStore.clear();
    });
}
