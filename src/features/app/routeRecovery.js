export const lastHuddleRouteStorageKey = "huddle:last-huddle-route";
export function getReloadRouteRecovery({ currentPath, lastHuddleRoute }) {
  if (currentPath !== "/" || !lastHuddleRoute || !isHuddleRoute(lastHuddleRoute)) {
    return null;
  }
  return lastHuddleRoute;
}
function isHuddleRoute(path) {
  return /^\/topics\/[^/]+(?:\/(?:settings|participation|media|pins))?$/.test(path);
}
