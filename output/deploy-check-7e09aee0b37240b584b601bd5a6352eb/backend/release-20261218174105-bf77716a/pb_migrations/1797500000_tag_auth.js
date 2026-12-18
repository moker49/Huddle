migrate((app) => {
  const users = app.findCollectionByNameOrId("users");
  users.fields.getByName("email").required = false;
  users.fields.add(new TextField({ name: "tag", max: 41, pattern: "^@[^@#\\s]{1,40}$" }));
  users.indexes.push("CREATE UNIQUE INDEX idx_users_tag ON users(tag) WHERE tag != ''");
  app.save(users);
  const records = app.findRecordsByFilter("users", "", "", 0, 0);
  for (const user of records) {
    const profiles = app.findRecordsByFilter("profiles", "account={:id}", "", 1, 0, {
      id: user.id,
    });
    const tag = profiles[0]?.getString("tag");
    user.set("tag", tag || "@user" + user.id);
    app.save(user);
  }
  users.fields.getByName("tag").required = true;
  users.passwordAuth.identityFields = ["tag"];
  app.save(users);
});
