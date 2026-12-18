routerAdd("POST", "/api/register", (e) => {
  const data = e.requestInfo().body;
  const token = typeof data.token === "string" ? data.token : "";
  const phone = typeof data.phone === "string" ? data.phone : "";
  const name = typeof data.displayName === "string" ? data.displayName.trim() : "";
  const password = typeof data.password === "string" ? data.password : "";
  if (
    !/^#[0-9]+$/.test(phone) ||
    !name ||
    name.length > 80 ||
    password.length < 8 ||
    password !== data.passwordConfirm
  )
      throw new BadRequestError("Could not register. Check your details and registration link.");
  e.app.runInTransaction((tx) => {
    const settings = tx.findRecordsByFilter("registration_settings", "enabled=true", "", 1, 0)[0];
    if (!settings || !token || settings.getString("secret") !== token)
      throw new BadRequestError("Could not register. Check your details and registration link.");
    if (tx.findRecordsByFilter("users", "phone={:phone}", "", 1, 0, { phone }).length)
      throw new BadRequestError("Could not register. Check your details and registration link.");
    const existing = tx.findRecordsByFilter("profiles", "phone={:phone}", "", 1, 0, { phone })[0];
    if (existing && !existing.getString("account").startsWith("ghost:"))
      throw new BadRequestError("Could not register. Check your details and registration link.");
    const collection = tx.findCollectionByNameOrId("users");
    const user = new Record(collection);
    const principal = existing
      ? existing.getString("account")
      : "person:" + $security.randomString(32);
    user.set("phone", phone);
    user.set("principal", principal);
    user.set("password", password);
    tx.save(user);
    const profile = existing || new Record(tx.findCollectionByNameOrId("profiles"));
    profile.set("account", principal);
    profile.set("phone", phone);
    profile.set("displayName", name);
    if (!existing) profile.set("stamp", new Date().toISOString());
    tx.save(profile);
    for (const m of tx.findRecordsByFilter("memberships", "person={:principal}", "", 0, 0, {
      principal,
    })) {
      const topic = m.getString("topic");
      for (const member of tx.findRecordsByFilter(
        "memberships",
        "topic={:topic} && status='active'",
        "",
        0,
        0,
        { topic },
      )) {
        member.set("revision", member.getInt("revision") + 1);
        tx.save(member);
      }
    }
  });
  return e.json(200, { ok: true });
});
