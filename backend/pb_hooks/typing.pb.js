// Presence is ephemeral. Never write messages, bump revisions or notify devices.
routerAdd("POST", "/api/huddle/typing", e => {
  const {topicId,typing} = e.requestInfo().body;
  if (typeof topicId !== "string" || !/^[a-z0-9]{15}$/.test(topicId) || typeof typing !== "boolean")
    throw new BadRequestError("Invalid typing state.");
  const person = e.auth.getString("principal");
  const members = new Set(Array.from(e.app.findRecordsByFilter("memberships",
    "topic={:topicId} && status='active'", "", 0, 0, {topicId}), row => row.getString("person")));
  if (!members.has(person)) throw new ForbiddenError("This huddle is unavailable.");
  const name = "typing-" + topicId;
  const event = new SubscriptionMessage({name,data:JSON.stringify({person,typing})});
  for (const batch of e.app.subscriptionsBroker().chunkedClients(100)) {
    for (const client of batch) {
      if (!client.hasSubscription(name)) continue;
      const recipient = client.get("auth")?.getString("principal");
      if (recipient !== person && members.has(recipient)) client.send(event);
    }
  }
  return e.json(200,{});
}, $apis.requireAuth("users"));
