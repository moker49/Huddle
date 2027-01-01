import { test } from "node:test";
import assert from "node:assert/strict";
import { getReloadRouteRecovery } from "../routeRecovery.js";
test("a fresh app load at home restores the last huddle route", () => {
  assert.equal(
    getReloadRouteRecovery({
      currentPath: "/",
      lastHuddleRoute: "/topics/huddle-1",
    }),
    "/topics/huddle-1",
  );
});
test("huddle tabs survive reload, including participation notification links", () => {
  for (const tab of ["participation", "media", "pins"]) {
    const path = "/topics/huddle-1/" + tab;
    assert.equal(getReloadRouteRecovery({ currentPath: "/", lastHuddleRoute: path }), path);
  }
  assert.equal(getReloadRouteRecovery({ currentPath: "/", lastHuddleRoute: "/topics/huddle-1/unknown" }), null);
});
test("route recovery ignores non-home paths and non-huddle routes", () => {
  assert.equal(
    getReloadRouteRecovery({
      currentPath: "/profile",
      lastHuddleRoute: "/topics/huddle-1",
    }),
    null,
  );
  assert.equal(
    getReloadRouteRecovery({
      currentPath: "/",
      lastHuddleRoute: "/profile",
    }),
    null,
  );
});
