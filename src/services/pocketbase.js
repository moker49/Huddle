import PocketBase, { LocalAuthStore } from "pocketbase";
import { createDataCache } from "./dataCache.js";

export const pb = new PocketBase(
  import.meta.env?.VITE_POCKETBASE_URL || "/",
  new LocalAuthStore("huddle-auth"),
);
pb.autoCancellation(false);
const cache = createDataCache();
cache.setScope(pb.authStore.isValid ? pb.authStore.record?.id : null);
pb.authStore.onChange(() => cache.setScope(pb.authStore.isValid ? pb.authStore.record?.id : null));
const cachedActions = new Set(["profile", "contacts", "topics", "abandoned", "topic", "messages", "reaction-favorites", "notification-preferences"]);
const invalidatedByAction = {
  "invitation-badge": [],
  "invitation-options": [],
  "see-invitations": ["abandoned"],
  "ignore-invitation": ["abandoned"],
  "media-page": [],
  "media-canvas": [],
  "canvas-open": ["messages"],
  "canvas-release": ["messages"],
  "canvas-save": ["messages"],
  "canvas-renew": [],
  "save-profile": ["profile"],
  "add-contact": ["contacts", "topics"],
  "create-topic": ["contacts", "topics", "abandoned"],
  "update-topic": ["contacts", "topics", "abandoned", "topic", "messages"],
  "update-details": ["topics", "abandoned", "topic", "messages"],
  "respond": ["topic","topics"],
  "reset-participation": ["topic","topics"],
  "update-members": ["contacts", "topics", "abandoned", "topic", "messages"],
  "set-notification-preferences": ["notification-preferences"],
  "set-notification-override": ["topics", "topic"],
  "pin-topic": ["topics", "topic"],
  "vote": ["topics", "topic", "messages"],
  "end-poll": ["topics", "topic", "messages"],
  "pin-message": ["topics", "topic", "messages"],
  "read": ["topics", "topic", "messages"],
  "link-check": [],
  "send": ["topics", "topic", "messages"],
  "edit": ["topics", "topic", "messages"],
  "delete-message": ["topics", "topic", "messages"],
  "toggle-reaction": ["messages", "reaction-favorites"],
  "reaction-overview": [],
  "leave": ["topics", "abandoned", "topic", "messages"],
  "rejoin": ["contacts", "topics", "abandoned", "topic", "messages"],
};
export const onDataUpdate = cache.onUpdate;
export const peekCachedMessages = body => cache.peek("messages", body);
export function primeTopicFromList(topicId) {
  const topic = cache.peek("topics", {})?.find((item) => item.id === topicId);
  if (topic) cache.seed("topic", { topicId }, { topic });
}

export async function sendWithTimeout(path, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    return await pb.send(path, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

const changesLinkedDetails = new Set(["update-topic", "update-details", "update-members", "leave", "rejoin"]);

function invalidateMutation(action, body) {
  // A linked send also creates a backlink in each destination.
  const ids = body.topicId ? [body.topicId, ...(body.linkedTopics || [])] : undefined;
  cache.invalidate(invalidatedByAction[action], ids, changesLinkedDetails.has(action));
}

export async function request(action, body = {}, { prefetch = false, fresh = false, thumbnail, warm } = {}) {
  const token = pb.authStore.token;
  try {
    const fetcher = async () => {
      const options = { method: "POST", body };
      if (thumbnail) {
        options.body = new FormData();
        options.body.append("payload", JSON.stringify(body));
        if (warm) options.body.append("warm",warm,warm.type === "image/webp" ? "warm.webp" : "warm.png");
        options.body.append("thumbnail", thumbnail, "remix." + (thumbnail.type === "image/png" ? "png" : "webp"));
      }
      if (prefetch) options.fetch = (url, init) => fetch(url, { ...init, priority: "low" });
      const path = "/api/huddle/" + action;
      try {
        return await (cachedActions.has(action) || thumbnail || action.startsWith("canvas-") || action.startsWith("media-") || action.startsWith("message-") ? sendWithTimeout(path, options) : pb.send(path, options));
      } catch (error) {
        if (error.status === 401 && token === pb.authStore.token) pb.authStore.clear();
        throw error;
      }
    };
    if (action === "message-search" || action === "message-window") return await fetcher();
    if (cachedActions.has(action)) {
      return await (prefetch ? cache.prefetch : fresh ? cache.refresh : cache.read)(action, body, fetcher);
    }
    invalidateMutation(action, body);
    const result = await fetcher();
    invalidateMutation(action, body);
    return result;
  } catch (error) {
    if (error.status === 401 && token === pb.authStore.token) pb.authStore.clear();
    throw Error(error.response?.message || "Unable to reach Huddle. Check your connection.");
  }
}

export function subscribe(onChange, topicId) {
  return pb.collection("memberships").subscribe("*", (event) => {
    const actions = event.action === "create" || event.record.status !== "active"
      ? ["contacts", "topics", "abandoned", "topic", "messages"]
      : ["topics", "topic", "messages"];
    cache.invalidate(actions, [event.record.topic], true);
    if (!topicId || event.record.topic === topicId) onChange(event.record);
  });
}
