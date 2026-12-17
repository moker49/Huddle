// One transaction per operation. The authenticated account is supplied by
// PocketBase. No action takes an acting user or author from the request body.
module.exports = function handle(db, me, action, input) {
  function check(ok, message) {
    if (!ok) throw new BadRequestError(message);
  }
  const now = () => new Date().toISOString();
  const text = (value) => (typeof value === "string" ? value.trim() : "");
  function rows(table, filter, params, sort = "", limit = 0, offset = 0) {
    return db.findRecordsByFilter(table, filter, sort, limit, offset, params);
  }
  function one(table, filter, params) {
    return rows(table, filter, params, "", 1)[0];
  }
  function save(table, record, values) {
    const row = record || new Record(db.findCollectionByNameOrId(table));
    for (const key of Object.keys(values)) row.set(key, values[key]);
    db.save(row);
    return row;
  }
  function profile(id) {
    return one("profiles", "account={:id}", { id });
  }
  function person(p) {
    return {
      id: p.getString("account"),
      displayName: p.getString("displayName"),
      tag: p.getString("tag"),
      phoneNumber: p.getString("phone"),
      createdAt: p.getString("stamp"),
    };
  }
  const self = profile(me);
  if (action === "profile")
    return self
      ? person(self)
      : {
          id: me,
          displayName: "",
          tag: db.findRecordById("users", me).getString("tag"),
          phoneNumber: "",
        };
  if (action === "save-profile") {
    const displayName = text(input.displayName).replace(/[@#]/g, "").trim();
    const tag = text(input.tag).toLowerCase();
    const phone = text(input.phoneNumber);
    check(displayName && displayName.length <= 80, "Enter a display name up to 80 characters.");
    check(tag, "A tag is required.");
    check(!tag || /^@[^@#\s]{1,40}$/.test(tag), "Enter a tag without spaces.");
    check(!phone || /^#\d+$/.test(phone), "Enter a numeric phone number.");
    if (tag)
      check(
        !one("profiles", "tag={:tag} && account!={:me}", { tag, me }),
        "Tag is already in use.",
      );
    const account = db.findRecordById("users", me);
    const tagOwner = one("users", "tag={:tag} && id!={:me}", { tag, me });
    check(!tagOwner, "Tag is already in use.");
    account.set("tag", tag);
    db.save(account);
    const existing = phone && one("profiles", "phone={:phone} && account!={:me}", { phone, me });
    if (existing) {
      const ghost = existing.getString("account");
      check(ghost.startsWith("ghost:"), "Phone number is already in use.");
      for (const contact of rows("contacts", "person={:ghost} || friend={:ghost}", { ghost })) {
        const other =
          contact.getString("person") === ghost
            ? contact.getString("friend")
            : contact.getString("person");
        db.delete(contact);
        if (other !== me && !one("contacts", "person={:me} && friend={:other}", { me, other }))
          save("contacts", null, { person: me, friend: other });
        if (other !== me && !one("contacts", "person={:other} && friend={:me}", { me, other }))
          save("contacts", null, { person: other, friend: me });
      }
      for (const member of rows("memberships", "person={:ghost}", { ghost })) {
        const topic = member.getString("topic");
        const prior = one("memberships", "person={:me} && topic={:topic}", { me, topic });
        if (prior) db.delete(member);
        else {
          member.set("person", me);
          db.save(member);
        }
        for (const participant of rows("memberships", "topic={:topic} && status='active'", {
          topic,
        })) {
          participant.set("revision", participant.getInt("revision") + 1);
          db.save(participant);
        }
      }
      db.delete(existing);
    }
    return person(
      save("profiles", self, {
        account: me,
        displayName,
        tag,
        phone,
        stamp: self ? self.getString("stamp") : now(),
      }),
    );
  }
  check(self, "Complete your profile first.");
  function linked(person, friend) {
    return one("contacts", "person={:person} && friend={:friend}", { person, friend });
  }
  function connect(a, b) {
    if (a === b || linked(a, b)) return;
    save("contacts", null, { person: a, friend: b });
    save("contacts", null, { person: b, friend: a });
  }
  if (action === "contacts") {
    return rows("contacts", "person={:me}", { me })
      .map((c) => profile(c.getString("friend")))
      .filter(Boolean)
      .map(person);
  }
  if (action === "add-contact") {
    const key = text(input.identifier).toLowerCase();
    check(key, "Enter a tag or phone number.");
    let other = one("profiles", "tag={:key} || phone={:key}", { key });
    if (!other && /^#\d+$/.test(key)) {
      other = new Record(db.findCollectionByNameOrId("profiles"));
      other.set("account", "ghost:" + key);
      other.set("phone", key);
      other.set("stamp", now());
      db.save(other);
    }
    check(other, "No account found for this tag.");
    check(other.getString("account") !== me, "You cannot add yourself.");
    connect(me, other.getString("account"));
    return person(other);
  }

  function members(topic) {
    return rows("memberships", "topic={:topic} && status='active'", { topic });
  }
  function membership(topic, person) {
    return one("memberships", "topic={:topic} && person={:person}", { topic, person });
  }
  function setStatus(topic, person, status) {
    const prior = membership(topic, person);
    save("memberships", prior, { topic, person, status, pinned: false });
  }
  function describe(h, m) {
    const active = m.getString("status") === "active";
    const topic = h.id;
    const unreadCount = active
      ? db.countRecords(
          "messages",
          $dbx.exp("topic = {:topic} AND seq > {:read} AND author != {:me}", {
            topic,
            read: m.getInt("readThrough"),
            me,
          }),
        )
      : 0;
    return {
      id: topic,
      title: h.getString("title"),
      icon: h.getString("icon"),
      ownerId: h.getString("owner"),
      createdAt: h.getString("stamp"),
      autoArchiveAt: h.getString("archive") || null,
      memberIds: active ? members(topic).map((row) => row.getString("person")) : [],
      isPinned: m.getBool("pinned"),
      pinnedMessageId: active ? h.getString("pinnedMessage") : "",
      unreadCount,
    };
  }
  if (action === "topic") {
    const topic = text(input.topicId);
    const mine = membership(topic, me);
    if (!mine || mine.getString("status") !== "active") return { topic: null };
    return { topic: describe(db.findRecordById("huddles", topic), mine) };
  }
  if (action === "topics" || action === "abandoned") {
    const status = action === "topics" ? "active" : "left";
    return rows("memberships", "person={:me} && status={:status}", { me, status }).map((m) =>
      describe(db.findRecordById("huddles", m.getString("topic")), m),
    );
  }

  const creating = action === "create-topic";
  let topic = text(input.topicId);
  let mine = creating ? null : membership(topic, me);
  if (!creating) {
    const required = action === "rejoin" ? "left" : "active";
    if (!mine || mine.getString("status") !== required)
      throw new ForbiddenError("This huddle is unavailable.");
  }
  let h = creating ? null : db.findRecordById("huddles", topic);
  function notify() {
    db.save(h);
    for (const m of members(topic)) {
      m.set("revision", m.getInt("revision") + 1);
      db.save(m);
    }
  }
  const name = self.getString("displayName");
  function append(body, activity = "", reply = "") {
    const seq = h.getInt("sequence") + 1;
    h.set("sequence", seq);
    return save("messages", null, {
      topic,
      seq,
      body,
      activity,
      reply,
      author: me,
      authorName: name,
      stamp: now(),
    });
  }
  function activity(kind, label) {
    append(name + " " + label, kind);
  }
  if (creating || action === "update-topic") {
    const title = text(input.title);
    const icon = text(input.icon);
    const archive = text(input.autoArchiveAt);
    check(title && title.length <= 80, "Enter a huddle title up to 80 characters.");
    check(!icon || /^[a-z0-9-]{1,100}$/.test(icon), "Invalid icon.");
    check(!archive || !isNaN(Date.parse(archive)), "Invalid archive date.");
    check(Array.isArray(input.memberIds), "Select members.");
    const ids = [me];
    for (const id of input.memberIds) {
      if (ids.includes(id)) continue;
      check(typeof id === "string" && linked(me, id), "Select members from your network.");
      ids.push(id);
    }
    check(ids.length > 1, "Select another member.");
    const previous = creating ? [] : members(topic).map((m) => m.getString("person"));
    if (creating) {
      h = save("huddles", null, { owner: me, title, icon, archive, stamp: now() });
      topic = h.id;
      activity("huddle_created", "created " + title);
    } else {
      if (title !== h.getString("title"))
        activity("title_updated", "renamed the huddle to " + title);
      if (icon !== h.getString("icon")) activity("icon_updated", "changed the huddle icon");
      if (archive !== h.getString("archive"))
        activity("auto_archive_updated", "changed the archive date");
      h.set("title", title);
      h.set("icon", icon);
      h.set("archive", archive);
    }
    for (const id of previous) {
      if (!ids.includes(id)) {
        setStatus(topic, id, "removed");
        activity("member_removed", "removed " + profile(id).getString("displayName"));
      }
    }
    for (const id of ids) {
      if (previous.includes(id)) continue;
      setStatus(topic, id, "active");
      if (id !== me) activity("member_added", "added " + profile(id).getString("displayName"));
      for (const other of ids) connect(id, other);
    }
    notify();
    return describe(h, membership(topic, me));
  }
  if (action === "leave" || action === "rejoin") {
    const leaving = action === "leave";
    setStatus(topic, me, leaving ? "left" : "active");
    if (!leaving) for (const m of members(topic)) connect(me, m.getString("person"));
    activity(
      leaving ? "member_left" : "member_rejoined",
      leaving ? "left the huddle" : "rejoined the huddle",
    );
    notify();
    return;
  }
  if (action === "pin-topic" || action === "read") {
    if (action === "pin-topic") mine.set("pinned", input.pinned === true);
    else {
      // Do not count a concurrent arrival as seen before it reaches the browser.
      const through = getMessage(text(input.messageId)).getInt("seq");
      if (through <= mine.getInt("readThrough")) return;
      mine.set("readThrough", through);
    }
    db.save(mine);
    return;
  }
  function getMessage(id) {
    const row = one("messages", "topic={:topic} && id={:id}", { topic, id });
    check(row, "Message not found in this huddle.");
    return row;
  }
  function message(row) {
    return {
      id: row.id,
      huddle_id: topic,
      body: row.getString("body"),
      kind: row.getString("activity") ? "system" : "user",
      activity_type: row.getString("activity") || null,
      author_id: row.getString("author"),
      author_name: row.getString("authorName"),
      created_at: row.getString("stamp"),
      reply_to_message_id: row.getString("reply") || null,
      edited_at: row.getString("edited") || null,
      deleted_at: row.getString("deleted") || null,
      is_unread: row.getString("author") !== me && row.getInt("seq") > mine.getInt("readThrough"),
    };
  }
  if (action === "messages") {
    const limit = Number.isInteger(input.limit) && input.limit > 0 ? input.limit : 0;
    let before = h.getInt("sequence") + 1;
    if (input.beforeId) before = getMessage(text(input.beforeId)).getInt("seq");
    if (input.messageId) {
      check(limit > 0, "Missing segment size.");
      const index = h.getInt("sequence") - getMessage(text(input.messageId)).getInt("seq");
      const page = Math.floor(index / limit) + (input.relativeSegment || 0);
      if (page < 0) return [];
      before -= page * limit;
    }
    // Map to a JS array before reversing. Reversing a Go-backed slice can duplicate records.
    return rows("messages", "topic={:topic} && seq < {:before}", { topic, before }, "-seq", limit)
      .map(message)
      .reverse();
  }
  if (action === "send") {
    const body = text(input.body);
    check(body && body.length <= 12000, "Enter a message up to 12000 characters.");
    const reply = text(input.replyToMessageId);
    if (reply) check(!getMessage(reply).getString("deleted"), "Cannot reply to a deleted message.");
    const row = append(body, "", reply);
    notify();
    return message(row);
  }
  if (action === "pin-message") {
    const id = text(input.messageId);
    if (id) {
      const target = getMessage(id);
      check(
        !target.getString("deleted") && !target.getString("activity"),
        "Cannot pin this message.",
      );
    }
    h.set("pinnedMessage", id);
    activity(
      id ? "message_pinned" : "message_unpinned",
      id ? "pinned a message" : "unpinned a message",
    );
    notify();
    return;
  }
  if (action === "edit" || action === "delete-message") {
    const row = getMessage(text(input.messageId));
    if (row.getString("author") !== me || row.getString("activity"))
      throw new ForbiddenError("Only the author can change this message.");
    check(!row.getString("deleted"), "Message already deleted.");
    if (action === "edit") {
      const body = text(input.body);
      check(body && body.length <= 12000, "Enter a message up to 12000 characters.");
      row.set("body", body);
      row.set("edited", now());
    } else {
      row.set("body", "");
      row.set("deleted", now());
      if (h.getString("pinnedMessage") === row.id) h.set("pinnedMessage", "");
    }
    db.save(row);
    notify();
    return message(row);
  }
  throw new BadRequestError("Unknown action.");
};
