import PocketBase, { LocalAuthStore } from "pocketbase";

export const pb = new PocketBase(
  import.meta.env?.VITE_POCKETBASE_URL || "/",
  new LocalAuthStore("huddle-auth"),
);
pb.autoCancellation(false);

export async function request(action, body = {}) {
  const token = pb.authStore.token;
  try {
    return await pb.send("/api/huddle/" + action, { method: "POST", body });
  } catch (error) {
    if (error.status === 401 && token === pb.authStore.token) pb.authStore.clear();
    throw Error(error.response?.message || "Unable to reach Huddle. Check your connection.");
  }
}

export function subscribe(onChange, topicId) {
  return pb.collection("memberships").subscribe("*", (event) => {
    if (!topicId || event.record.topic === topicId) onChange(event.record);
  });
}
