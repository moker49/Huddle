import { userService } from "../services/userService.js";
import { topicService } from "../services/topicService.js";
import { messageService } from "../services/messageService.js";
import { connectionService } from "../services/connectionService.js";
import { clearLocalAppData } from "../services/localDataService.js";
import { getGoogleAvatarUrl } from "../features/users/googleAvatar.js";
import { hasCompleteLocalIdentity } from "../features/users/identity.js";
import {
  getReloadRouteRecovery,
  lastHuddleRouteStorageKey,
} from "../features/app/routeRecovery.js";
import { app, button, el, report } from "./ui.js";
import { profile } from "./profile.js";
import { home, abandoned, topicForm } from "./topics.js";
import { chat } from "./chat.js";

const { supabase } = await import("../services/supabaseClient.js");
let session;
let route;
let filters = { query: "", selected: [] };

function go(path, replace = false) {
  history[replace ? "replaceState" : "pushState"]({}, "", path);
  render();
}

function signIn() {
  const google = button(
    "Continue with Google",
    async () => {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: location.origin + "/auth",
          queryParams: { prompt: "select_account" },
        },
      });
      if (error) throw error;
    },
    "google",
    "primary",
  );
  const clear = button("Clear local storage", async () => {
    if (confirm("Clear Huddle data and drafts from this browser?")) {
      await clearLocalAppData();
      report();
    }
  });
  app.replaceChildren(
    el("section", "signin stack", el("h1", "", "Sign in to Huddle"), google, clear),
  );
}

async function render() {
  route?.abort();
  route = new AbortController();
  const { signal } = route;
  report();
  app.replaceChildren(el("p", "center", "Loading…"));
  try {
    if (!session) return signIn();
    let user = await userService.getUser();
    if (signal.aborted) return;
    const photo = getGoogleAvatarUrl(session);
    if (photo && photo !== user.avatarUrl) user = await userService.updateAvatarUrl(photo);
    if (signal.aborted) return;
    const path = location.pathname;
    if (!hasCompleteLocalIdentity(user) && path !== "/profile") return go("/profile", true);
    if (path === "/auth") return go("/", true);
    if (path.startsWith("/topics/")) sessionStorage.setItem(lastHuddleRouteStorageKey, path);
    else sessionStorage.removeItem(lastHuddleRouteStorageKey);

    const ctx = { user, go, signal, filters, signOut, refresh: render };
    if (path === "/profile") return await profile(ctx);
    if (path === "/abandoned-huddles") return await abandoned(ctx);
    const connections = await connectionService.listConnections();
    if (signal.aborted) return;
    ctx.connections = connections;
    if (path === "/") return await home(ctx);
    if (path === "/topics/new") return await topicForm(ctx);
    const match = path.match(/^\/topics\/([^/]+)(\/settings)?$/);
    if (!match) return go("/", true);
    const topic = await topicService.getTopic(match[1]);
    if (signal.aborted) return;
    if (!topic) throw Error("This huddle is no longer available.");
    if (match[2]) return await topicForm(ctx, topic);
    await chat(ctx, topic);
  } catch (error) {
    if (signal.aborted) return;
    report(error);
    app.replaceChildren(
      el(
        "section",
        "stack",
        button("Retry", () => location.reload()),
        button("Huddles", () => go("/")),
        button("Sign out", signOut),
      ),
    );
  }
}

async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

async function setSession(next) {
  const id = next?.user.id ?? null;
  if (session !== undefined && (session?.user.id ?? null) === id) return;
  session = next;
  filters = { query: "", selected: [] };
  for (const service of [userService, topicService, messageService, connectionService])
    service.setAccountScope(id);
  if (!id) {
    sessionStorage.removeItem(lastHuddleRouteStorageKey);
    if (location.pathname !== "/auth") return go("/auth", true);
  }
  await render();
}

if (!supabase) {
  app.textContent = "Set the Supabase URL and publishable key in .env, then restart Huddle.";
} else {
  if (performance.getEntriesByType("navigation")[0]?.type === "reload") {
    const saved = getReloadRouteRecovery({
      currentPath: location.pathname,
      lastHuddleRoute: sessionStorage.getItem(lastHuddleRouteStorageKey),
    });
    if (saved) history.replaceState({}, "", saved);
  }
  window.onpopstate = render;
  supabase.auth.onAuthStateChange((event, next) => {
    // Leave the auth callback before making further Supabase requests.
    setTimeout(() => setSession(next).catch(report), 0);
  });
}
