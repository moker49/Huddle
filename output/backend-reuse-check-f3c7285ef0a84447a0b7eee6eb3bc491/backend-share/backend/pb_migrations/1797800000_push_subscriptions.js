migrate((app) => {
  const subscriptions = new Collection({
    type: "base", name: "push_subscriptions",
    fields: [
      { name: "owner", type: "text", required: true },
      { name: "endpoint", type: "text", required: true, max: 2048 },
      { name: "p256dh", type: "text", required: true, max: 256 },
      { name: "auth", type: "text", required: true, max: 256 },
    ],
    indexes: ["CREATE UNIQUE INDEX push_endpoint ON push_subscriptions(endpoint)"],
    listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
  });
  app.save(subscriptions);
});
