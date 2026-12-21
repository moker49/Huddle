import { topicService } from './topicService.js';
import { onDataUpdate } from './pocketbase.js';

let generation = 0;
let stopSubscription;
let stopCache;
let active = false;
let version = 0;

export async function refreshUnreadBadge() {
  if (!active || typeof navigator.setAppBadge !== 'function') return;
  const current = generation;
  const request = ++version;
  try {
    const topics = await topicService.listTopics();
    if (!active || current !== generation || request !== version) return;
    const total = topics.reduce((sum, topic) => sum + (Number.isSafeInteger(topic.unreadCount) && topic.unreadCount > 0 ? topic.unreadCount : 0), 0);
    await navigator.setAppBadge(total);
  } catch { /* Badge support and connectivity must not interrupt the app. */ }
}

export function stopUnreadBadge() {
  active = false;
  generation++;
  stopSubscription?.();
  stopSubscription = undefined;
  stopCache?.();
  stopCache = undefined;
  document.removeEventListener('visibilitychange', onVisibility);
  if (typeof navigator.clearAppBadge === 'function') navigator.clearAppBadge().catch(() => {});
}

function onVisibility() {
  if (!document.hidden) refreshUnreadBadge();
}

export async function startUnreadBadge() {
  stopUnreadBadge();
  if (typeof navigator.setAppBadge !== 'function') return;
  active = true;
  const current = generation;
  stopCache = onDataUpdate((action) => { if (action === 'topics') refreshUnreadBadge(); });
  document.addEventListener('visibilitychange', onVisibility);
  refreshUnreadBadge();
  try {
    const stop = await topicService.subscribeToTopicChanges(refreshUnreadBadge);
    if (!active || current !== generation) stop();
    else stopSubscription = stop;
  } catch { /* Refresh when the app becomes visible if realtime is unavailable. */ }
}
