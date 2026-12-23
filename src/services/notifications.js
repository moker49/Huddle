import { pb, request } from './pocketbase.js';

export async function notificationState() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return { supported: false };
  const registration = await navigator.serviceWorker.register('/sw.js');
  const subscription = await registration.pushManager.getSubscription();
  const key = subscription ? undefined : (await pb.send('/api/push/key')).publicKey;
  return { supported: true, registration, key, subscription };
}

export async function enableNotifications(state) {
  const key = state.subscription ? undefined : Uint8Array.from(atob(state.key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - state.key.length % 4) % 4)), c => c.charCodeAt(0));
  const subscription = state.subscription || await state.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  try {
    await pb.send('/api/push/subscribe', { method: 'POST', body: subscription.toJSON() });
  } catch (error) {
    if (!state.subscription) await subscription.unsubscribe();
    throw error;
  }
}

export async function disableNotifications() {
  const registration = await navigator.serviceWorker.getRegistration('/');
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return;
  await pb.send('/api/push/unsubscribe', { method: 'POST', body: { endpoint: subscription.endpoint } });
  await subscription.unsubscribe();
}

export const getNotificationPreferences = () => request("notification-preferences");
export const setNotificationPreferences = (changes) => request("set-notification-preferences", changes);
export const setNotificationOverride = (topicId, value) => request("set-notification-override", { topicId, value });
