migrate(app => {
  app.save(new Collection({
    type: "base", name: "android_devices",
    fields: ["owner", "token", "secret"].map(name => ({ name, type: "text", required: true, max: 2048 })),
    indexes: [
      "CREATE UNIQUE INDEX device_token ON android_devices(token)",
      "CREATE UNIQUE INDEX device_secret ON android_devices(secret)",
      "CREATE INDEX device_owner ON android_devices(owner)",
    ],
    listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
  }));
});
