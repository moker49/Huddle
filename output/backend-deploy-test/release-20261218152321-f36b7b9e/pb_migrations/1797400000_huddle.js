// Only the authenticated owner can read their membership events. Other
// collections are private and accessed through the Huddle routes.
migrate((app) => {
  const users = app.findCollectionByNameOrId("users");
  users.createRule = "";
  users.listRule = null;
  users.viewRule = "id = @request.auth.id";
  users.updateRule = null;
  users.deleteRule = null;
  users.passwordAuth.enabled = true;
  users.oauth2.enabled = false;
  app.save(users);

  function table(name, columns, indexes, rule = null) {
    const fields = Object.entries(columns).map(([name, type]) => ({
      name,
      type,
      ...(type === "text" ? { max: 12000 } : {}),
    }));
    const collection = new Collection({
      type: "base",
      name,
      fields,
      indexes,
      listRule: rule,
      viewRule: rule,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    });
    app.save(collection);
  }
  table(
    "profiles",
    { account: "text", displayName: "text", tag: "text", phone: "text", stamp: "text" },
    [
      "CREATE UNIQUE INDEX profile_account ON profiles(account)",
      "CREATE UNIQUE INDEX profile_tag ON profiles(tag) WHERE tag != ''",
      "CREATE UNIQUE INDEX profile_phone ON profiles(phone) WHERE phone != ''",
    ],
  );
  table("contacts", { person: "text", friend: "text" }, [
    "CREATE UNIQUE INDEX contact_pair ON contacts(person,friend)",
  ]);
  table(
    "huddles",
    {
      owner: "text",
      title: "text",
      icon: "text",
      archive: "text",
      stamp: "text",
      pinnedMessage: "text",
      sequence: "number",
    },
    [],
  );
  table(
    "memberships",
    {
      person: "text",
      topic: "text",
      status: "text",
      pinned: "bool",
      readThrough: "number",
      revision: "number",
    },
    [
      "CREATE UNIQUE INDEX membership_pair ON memberships(person,topic)",
      "CREATE INDEX membership_topic ON memberships(topic,status)",
    ],
    "@request.auth.id != '' && person = @request.auth.id",
  );
  table(
    "messages",
    {
      topic: "text",
      seq: "number",
      author: "text",
      authorName: "text",
      body: "text",
      stamp: "text",
      activity: "text",
      reply: "text",
      edited: "text",
      deleted: "text",
    },
    ["CREATE UNIQUE INDEX message_sequence ON messages(topic,seq)"],
  );
});
