migrate((app) => {
  const memberships = app.findCollectionByNameOrId("memberships");
  memberships.fields.add(new TextField({ name: "notificationOverride", max: 3 }));
  app.save(memberships);
  app.save(new Collection({
    type: "base", name: "notification_preferences",
    fields: [{ name: "person", type: "text", required: true }, { name: "active", type: "bool" }, { name: "archived", type: "bool" }],
    indexes: ["CREATE UNIQUE INDEX notification_preferences_person ON notification_preferences(person)"],
    listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
  }));
}, (app) => {
  app.delete(app.findCollectionByNameOrId("notification_preferences"));
  const memberships = app.findCollectionByNameOrId("memberships");
  memberships.fields.removeByName("notificationOverride");
  app.save(memberships);
});
