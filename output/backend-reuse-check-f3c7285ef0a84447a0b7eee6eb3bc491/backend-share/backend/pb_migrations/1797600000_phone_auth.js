migrate((app) => {
  const users = app.findCollectionByNameOrId("users");
  users.fields.add(new TextField({ name: "phone", pattern: "^#[0-9]+$" }));
  users.fields.add(new TextField({ name: "principal", max: 100 }));
  users.indexes.push("CREATE UNIQUE INDEX idx_users_phone ON users(phone) WHERE phone != ''");
  users.indexes.push(
    "CREATE UNIQUE INDEX idx_users_principal ON users(principal) WHERE principal != ''",
  );
  users.createRule = null;
  app.save(users);
  for (const u of app.findRecordsByFilter("users", "", "", 0, 0)) {
    const p = app.findRecordsByFilter("profiles", "account={:id}", "", 1, 0, { id: u.id })[0];
    u.set("principal", u.id);
    if (p?.getString("phone")) u.set("phone", p.getString("phone"));
    app.save(u);
  }
  users.passwordAuth.identityFields = ["phone"];
  users.fields.getByName("tag").required = false;
  app.save(users);
  const members = app.findCollectionByNameOrId("memberships");
  members.listRule = "@request.auth.id != '' && person = @request.auth.principal";
  members.viewRule = members.listRule;
  app.save(members);
  const settings = new Collection({
    name: "registration_settings",
    type: "base",
    fields: [
      { name: "secret", type: "text", required: true, max: 256 },
      { name: "enabled", type: "bool" },
    ],
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
  });
  app.save(settings);
  const initial = new Record(settings);
  initial.set("secret", $security.randomString(48));
  initial.set("enabled", true);
  app.save(initial);
});
