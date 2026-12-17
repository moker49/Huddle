routerAdd(
  "POST",
  "/api/huddle/{action}",
  (e) => {
    const action = e.request.pathValue("action");
    const input = e.requestInfo().body;
    const handle = require(__hooks + "/huddle.js");
    let result;
    e.app.runInTransaction((tx) => {
      result = handle(tx, e.auth.getString("principal"), action, input);
    });
    return e.json(200, result ?? {});
  },
  $apis.requireAuth("users"),
);
