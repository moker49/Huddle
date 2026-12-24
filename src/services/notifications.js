import { pb, request } from './pocketbase.js';

let registrationPromise, keyPromise, deviceState, pendingCheck;
export const cachedNotificationState = () => deviceState;

function pushKey() {
  return keyPromise ??= pb.send('/api/push/key').then(result => result.publicKey)
    .catch(error => { keyPromise = undefined; throw error; });
}

async function checkDevice() {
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
