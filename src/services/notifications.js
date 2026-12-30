import { pb, request } from './pocketbase.js';

import { nativePush, pushCommand } from "../web/native.js";

const command = action => pushCommand(action, pb.authStore.record?.id);
async function registerAndroid(state) {
  if (!state.allowed) throw Error("Allow notifications in Android settings.");
  if (!state.token) throw Error("Unable to register with Firebase. Try again.");
  if (registeredToken === state.token) return;
  await pb.send("/api/push/android", { method: "POST", body: { token: state.token, secret: state.secret } });
  registeredToken = state.token;
}

let registeredToken;
let registrationPromise, keyPromise, deviceState, pendingCheck;
export const cachedNotificationState = () => deviceState;

function pushKey() {
  return keyPromise ??= pb.send('/api/push/key').then(result => result.publicKey)
    .catch(error => { keyPromise = undefined; throw error; });
}

async function checkDevice() {
  if (nativePush) {
    const state = await command("state");
    if (state.enabled && state.allowed && state.token) registerAndroid(state).catch(() => {});
    return { supported: true, native: true, subscription: state.enabled, blocked: !state.allowed };
  }
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return { supported: false };
  const registration = await (registrationPromise ??= navigator.serviceWorker.register('/sw.js')
    .catch(error => { registrationPromise = undefined; throw error; }));
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription && Notification.permission !== 'denied') pushKey().catch(() => {});
  return { supported: true, registration, subscription };
}

export function notificationState() {
  if (pendingCheck) return pendingCheck;
  const check = checkDevice().then(state => {
    if (pendingCheck === check) deviceState = state;
    return deviceState;
  }).finally(() => { if (pendingCheck === check) pendingCheck = undefined; });
  pendingCheck = check;
  return check;
}

export async function enableNotifications(state) {
  if (state.native) {
    await registerAndroid(await command("enable"));
    await command("confirm");
    deviceState = { ...state, subscription: true, blocked: false };
    return;
  }
  const encoded = state.subscription ? undefined : await pushKey();
  const key = state.subscription ? undefined : Uint8Array.from(atob(encoded.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - encoded.length % 4) % 4)), c => c.charCodeAt(0));
  const subscription = state.subscription || await state.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  try {
    await pb.send('/api/push/subscribe', { method: 'POST', body: subscription.toJSON() });
    pendingCheck = undefined;
    deviceState = { ...state, subscription };
  } catch (error) {
    if (!state.subscription) await subscription.unsubscribe();
    throw error;
  }
}

export async function disableNotifications() {
  if (nativePush) {
    const { secret } = await command("remove");
    if (secret) await pb.send("/api/push/android", { method: "POST", body: { secret, remove: true } });
    if (secret) await command("reset");
    registeredToken = deviceState = pendingCheck = undefined;
    return;
  }
  const registration = await navigator.serviceWorker.getRegistration('/');
  const subscription = await registration?.pushManager.getSubscription();
  if (subscription) {
    await pb.send('/api/push/unsubscribe', { method: 'POST', body: { endpoint: subscription.endpoint } });
    await subscription.unsubscribe();
  }
  pendingCheck = undefined;
  if (deviceState) deviceState = { ...deviceState, subscription: null };
}

export const getNotificationPreferences = () => request("notification-preferences");
export const setNotificationPreferences = (changes) => request("set-notification-preferences", changes);
export const setNotificationOverride = (topicId, value) => request("set-notification-override", { topicId, value });
