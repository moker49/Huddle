migrate((app) => {
  for (const [name, fields, indexes] of [
    ["message_reactions", ["topic", "message", "person", "emoji"], ["CREATE UNIQUE INDEX reaction_unique ON message_reactions(message, person, emoji)", "CREATE INDEX reaction_message ON message_reactions(message)"]],
    ["reaction_usage", ["person", "emoji"], ["CREATE UNIQUE INDEX reaction_usage_unique ON reaction_usage(person, emoji)"]],
  ]) {
    app.save(new Collection({
      type: "base", name,
      fields: [...fields.map((field) => ({ name: field, type: "text", required: true, max: 128 })), ...(name === "reaction_usage" ? [{ name: "uses", type: "number" }] : [])],
      indexes, listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    }));
  }
});
