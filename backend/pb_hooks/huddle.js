// One transaction per operation. The authenticated account is supplied by
// PocketBase. No action takes an acting user or author from the request body.
module.exports = function handle(db, me, action, input, thumbnail) {
  function check(ok, message) {
    if (!ok) throw new BadRequestError(message);
  }
  const now = () => new Date().toISOString();
  const text = (value) => (typeof value === "string" ? value.trim() : "");
  function rows(table, filter, params, sort = "", limit = 0, offset = 0) {
    return db.findRecordsByFilter(table, filter, sort, limit, offset, params);
  }
  // IDs come from authorized rows. Bound the filter size even for full history reads.
  function groupRelated(table, field, ids, sort = "", condition = "") {
    const grouped = new Map();
    for (let start = 0; start < ids.length; start += 64) {
      const params = {};
      const filter = ids.slice(start, start + 64).map((id, index) => {
        params["id" + index] = id;
        return field + "={:id" + index + "}";
      }).join(" || ");
      for (const record of rows(table, condition ? "(" + filter + ") && " + condition : filter, params, sort)) {
        const id = record.getString(field);
        if (!grouped.has(id)) grouped.set(id, []);
        grouped.get(id).push(record);
      }
    }
    return grouped;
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
    return self ? person(self) : { id: me, displayName: "", phoneNumber: "" };
  if (action === "save-profile") {
    check(self, "Complete registration first.");
    const displayName = text(input.displayName).replace(/[@#]/g, "").trim();
    check(displayName && displayName.length <= 80, "Enter a display name up to 80 characters.");
    self.set("displayName", displayName);
    db.save(self);
    return person(self);
  }
  check(self, "Complete your profile first.");
  if (action === "notification-preferences" || action === "set-notification-preferences") {
    let record = one("notification_preferences", "person={:me}", { me });
    const prefs = record ? { active: record.getBool("active"), archived: record.getBool("archived") } : { active: true, archived: false };
    if (action === "set-notification-preferences") {
      for (const key of ["active", "archived"]) {
        if (Object.prototype.hasOwnProperty.call(input, key)) {
          check(typeof input[key] === "boolean", "Invalid notification preference.");
          prefs[key] = input[key];
        }
      }
      save("notification_preferences", record, { person: me, ...prefs });
    }
    return prefs;
  }
  if (action === "reaction-favorites") {
    const cutoff = Date.now() - 30 * 86400000;
    const usage = rows("reaction_usage", "person={:me}", { me });
    const recent = (row) => {
      try { return JSON.parse(row.getString("recentUses") || "[]").filter((time) => time >= cutoff).length; }
      catch (_) { return 0; }
    };
    const byRecent = usage.filter((row) => recent(row)).sort((a, b) => recent(b) - recent(a) || b.getInt("uses") - a.getInt("uses") || a.getString("emoji").localeCompare(b.getString("emoji")));
    const byTotal = usage.slice().sort((a, b) => b.getInt("uses") - a.getInt("uses") || a.getString("emoji").localeCompare(b.getString("emoji")));
    return [...new Set([...byRecent, ...byTotal].map((row) => row.getString("emoji")))].slice(0, 6);
  }
  function linked(person, friend) {
    return one("contacts", "person={:person} && friend={:friend}", { person, friend });
  }
  function connect(a, b) {
    if (a === b || linked(a, b)) return;
    save("contacts", null, { person: a, friend: b });
    save("contacts", null, { person: b, friend: a });
  }
  if (action === "contacts") {
    const friends = Array.from(rows("contacts", "person={:me}", { me }), row => row.getString("friend"));
    const profiles = groupRelated("profiles", "account", friends);
    return friends.map(id => profiles.get(id)?.[0]).filter(Boolean).map(person);
  }
  if (action === "add-contact") {
    const key = text(input.identifier).toLowerCase();
    check(key, "Enter a tag or phone number.");
    check(/^#\d+$/.test(key), "Enter a phone number.");
    let other = one("profiles", "phone={:key}", { key });
    if (!other && /^#\d+$/.test(key)) {
      other = new Record(db.findCollectionByNameOrId("profiles"));
      other.set("account", "ghost:" + key);
      other.set("phone", key);
      other.set("stamp", now());
      db.save(other);
    }
    check(other, "No account found for this number.");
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
    if (prior && h.getString("participation")) {
      const round = JSON.parse(h.getString("participation"));
      delete round.answers[person];
      round.revision++;
      h.set("participation",JSON.stringify(round));
    }
    save("memberships", prior, { topic, person, status, pinned: false, returnInvite:"" });
  }
  function invitation(row) {
    return JSON.parse(row.getString("returnInvite") || "{}");
  }
  function inviteStatus(row) {
    const state = invitation(row);
    if (state.id) return "pending";
    return state.silent || state.until > Date.now() ? "unavailable" : "invite";
  }
  function saveInvitation(row,state) {
    row.set("returnInvite",JSON.stringify(state));
    row.set("revision",row.getInt("revision")+1);
    db.save(row);
  }
  if (action === "invitation-badge" || action === "see-invitations") {
    const pending = rows("memberships","person={:me} && status='left' && returnInvite!=''",{me});
    const unseen = [];
    for (const row of pending) {
      const state = invitation(row);
      if (!state.id || state.seen) continue;
      if (action === "see-invitations" && Array.isArray(input.ids) && input.ids.includes(state.id)) saveInvitation(row,{...state,seen:true});
      else unseen.push(row.getString("topic"));
    }
    return {unseen};
  }
  function pinnedMessages(topic, pins) {
    return (pins ?? rows("messages","topic={:topic} && pinSequence>0",{topic},"-pinSequence")).map(row => ({
      id:row.id, authorId:row.getString("author"), authorName:row.getString("authorName"),
      createdAt:row.getString("stamp"), body:row.getString("body").slice(0,256),
      hasCanvas:!!row.getString("canvasData"), expiredAsset:row.getString("expiredAsset"),
      attachment:row.getString("giphyIds") ? "GIF" : row.getString("linkedTopics") ? "Huddle link" : "Attachment",
    }));
  }
  function describe(h, m, polls, pins) {
    const active = m.getString("status") === "active";
    const topic = h.id;
    const latestMessage = active ? rows("messages", "topic={:topic} && activity='' && deleted=''", { topic }, "-seq", 1)[0] : null;
    const unreadCount = active
      ? db.countRecords(
          "messages",
          $dbx.exp("topic = {:topic} AND seq > {:read} AND author != {:me} AND activity = ''", {
            topic,
            read: m.getInt("readThrough"),
            me,
          }),
        )
      : 0;
    return {
      id: topic,
      title: h.getString("title"),
      previousTitles: titleHistory(h),
      icon: h.getString("icon"),
      ownerId: h.getString("owner"),
      createdAt: h.getString("stamp"),
      activePolls: active ? (polls ?? rows("messages","topic={:topic} && pollOpen=true",{topic},"-seq")).map(row => ({
        id:row.id, question:row.getString("body"), voted:!!JSON.parse(row.getString("pollData")).votes[me],
      })) : [],
      latestMessageAt: latestMessage ? latestMessage.getString("stamp") : null,
      autoArchiveAt: h.getString("archive") || null,
      participation: active && h.getString("participation") ? JSON.parse(h.getString("participation")) : null,
      memberIds: active ? members(topic).map((row) => row.getString("person")) : [],
      isPinned: m.getBool("pinned"),
      notificationOverride: m.getString("notificationOverride") || null,
      pinnedMessageId: active ? h.getString("pinnedMessage") : "",
      pinnedMessages: active && h.getString("pinnedMessage") ? pinnedMessages(topic,pins) : [],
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
    const memberships = rows("memberships", "person={:me} && status={:status}", { me, status });
    const ids = memberships.map(m => m.getString("topic"));
    const polls = status === "active" ? groupRelated("messages","topic",ids,"-seq","pollOpen=true") : new Map();
    const huddles = ids.map(id => db.findRecordById("huddles",id));
    const pinnedTopics = status === "active" ? huddles.filter(h => h.getString("pinnedMessage")).map(h => h.id) : [];
    const pins = groupRelated("messages","topic",pinnedTopics,"-pinSequence","pinSequence>0");
    return memberships.map((m,i) => {
      const result = describe(huddles[i],m,polls.get(ids[i]) || [],pins.get(ids[i]) || []);
      if (status === "left") {
        const state = invitation(m);
        if (state.id) result.invitation = state;
      }
      return result;
    });
  }

  const creating = action === "create-topic";
  let topic = text(input.topicId);
  let mine = creating ? null : membership(topic, me);
  if (!creating) {
    const required = action === "rejoin" || action === "ignore-invitation" ? "left" : "active";
    if (!mine || mine.getString("status") !== required)
      throw new ForbiddenError("This huddle is unavailable.");
  }
  let h = creating ? null : db.findRecordById("huddles", topic);
  if (action === "ignore-invitation") {
    const state = invitation(mine);
    check(state.id && state.id === input.invitationId,"This invitation has changed.");
    saveInvitation(mine,input.silence === true ? {silent:true} : {until:Date.now()+7*86400000});
    return;
  }
  if (action === "invitation-options") {
    const options = {};
    for (const row of rows("memberships","topic={:topic} && status='left'",{topic})) {
      const person = row.getString("person");
      if (linked(me,person)) options[person] = inviteStatus(row);
    }
    return options;
  }
  if (action === "set-notification-override") {
    check(input.value === null || input.value === "on" || input.value === "off", "Invalid notification override.");
    mine.set("notificationOverride", input.value || "");
    mine.set("revision", mine.getInt("revision") + 1);
    db.save(mine);
    return { value: input.value };
  }

  function notify(target = h) {
    db.save(target);
    for (const m of members(target.id)) {
      m.set("revision", m.getInt("revision") + 1);
      db.save(m);
    }
  }
  const name = self.getString("displayName");
  function append(body, activity = "", reply = "", clientRequestId = "", links = [], target = h) {
    const seq = target.getInt("sequence") + 1;
    target.set("sequence", seq);
    return save("messages", null, {
      topic: target.id,
      linkedTopics: links.length ? JSON.stringify(links) : "",
      seq,
      body,
      activity,
      reply,
      author: me,
      authorName: name,
      clientRequestId,
      stamp: now(),
    });
  }
  function activity(kind, label) {
    append(name + " " + label, kind);
  }
  function titleHistory(record) {
    try {
      const titles = JSON.parse(record.getString("titleHistory") || "[]");
      return Array.isArray(titles) ? titles.filter((value) => typeof value === "string") : [];
    } catch (_) { return []; }
  }
  function rememberTitle(record, nextTitle) {
    const previous = record.getString("title");
    if (previous !== nextTitle) {
      const history = titleHistory(record).filter((value) => value !== previous);
      history.push(previous);
      record.set("titleHistory", JSON.stringify(history));
    }
  }
  function newRound() {
    return {id:$security.randomString(20),revision:0,answers:{}};
  }
  if (action === "respond" || action === "reset-participation") {
    let round = JSON.parse(h.getString("participation") || "null");
    check(round && input.roundId === round.id, "Participation has changed. Please try again.");
    let completion;
    if (action === "reset-participation") {
      round = newRound();
    } else {
      const previous = round.answers[me];
      const status = input.status;
      check(status === "going" || status === "declined", "Choose a response.");
      const note = text(input.note);
      check(!note || (status === "going" && note.length <= 100), "Enter a note up to 100 characters.");
      if (!previous || previous.status !== status || previous.note !== note) {
        round.answers[me] = {status,note};
        round.revision++;
        // Only a pending member can complete a round, including after a new member joins.
        if (!previous) {
          const active = members(topic);
          const answers = active.map(m => round.answers[m.getString("person")]);
          if (answers.every(Boolean))
            completion = {going:answers.filter(a => a.status === "going").length,total:active.length};
        }
      } else return {participation:round};
    }
    h.set("participation",JSON.stringify(round));
    notify();
    return {participation:round,completion};
  }
  if (action === "update-details") {
    const title = text(input.title);
    const icon = text(input.icon);
    const archive = text(input.autoArchiveAt);
    check(title && title.length <= 80, "Enter a huddle title up to 80 characters.");
    check(!icon || /^[a-z0-9-]{1,100}$/.test(icon), "Invalid icon.");
    check(!archive || !isNaN(Date.parse(archive)), "Invalid archive date.");
    if (title !== h.getString("title")) activity("title_updated", "renamed the huddle to " + title);
    if (icon !== h.getString("icon")) activity("icon_updated", "changed the huddle icon");
    if (archive !== h.getString("archive")) activity("auto_archive_updated", "changed the archive date");
    rememberTitle(h, title);
    h.set("title", title); h.set("icon", icon); h.set("archive", archive);
    notify();
    return describe(h, mine);
  }
  if (creating || action === "update-topic" || action === "update-members") {
    const title = action === "update-members" ? h.getString("title") : text(input.title);
    const icon = action === "update-members" ? h.getString("icon") : text(input.icon);
    const archive = action === "update-members" ? h.getString("archive") : text(input.autoArchiveAt);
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
    if (!creating) {
      for (const row of rows("memberships","topic={:topic} && status='left'",{topic})) {
        const person = row.getString("person");
        const index = ids.indexOf(person);
        if (index < 0) continue;
        check(!input.additions || (Array.isArray(input.additions) && input.additions.includes(person)),
          "Membership changed. Reopen settings to review members.");
        check(inviteStatus(row) === "invite","An invitation is pending or unavailable. Reopen settings to refresh.");
        saveInvitation(row,{id:$security.randomString(20),from:name,at:now(),seen:false});
        ids.splice(index,1);
      }
    }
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
      rememberTitle(h, title);
      h.set("title", title);
      h.set("icon", icon);
      h.set("archive", archive);
    }
    if (action !== "update-members" && input.trackParticipation !== undefined) {
      check(typeof input.trackParticipation === "boolean","Invalid participation setting.");
      if (input.trackParticipation && !h.getString("participation"))
        h.set("participation",JSON.stringify(newRound()));
      if (!input.trackParticipation && h.getString("participation")) {
        check(input.roundId === JSON.parse(h.getString("participation")).id, "Participation has changed. Reopen settings.");
        h.set("participation","");
      }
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
  function interactionTarget(id) {
    const row = getMessage(id);
    return row.getString("galleryRoot") ? getMessage(row.getString("galleryRoot")) : row;
  }
  const linkCache = new Map();
  function attachment(id) {
    if (linkCache.has(id)) return linkCache.get(id);
    const member = membership(id, me);
    const result = { type: "huddle" };
    if (member && ["active", "left"].includes(member.getString("status"))) {
      const target = db.findRecordById("huddles", id);
      result.title = target.getString("title");
      result.icon = target.getString("icon");
      result.autoArchiveAt = target.getString("archive");
      if (member.getString("status") === "active") {
        result.id = id;
        result.memberIds = members(id).map((m) => m.getString("person"));
      }
    }
    linkCache.set(id, result);
    return result;
  }
  function linkTargets() {
    const ids = input.linkedTopics === undefined ? [] : input.linkedTopics;
    check(Array.isArray(ids) && ids.length <= 100 && new Set(ids).size === ids.length, "Invalid huddle links.");
    return ids.map((id) => {
      check(typeof id === "string" && id && id !== topic && attachment(id).id, "Linked huddle unavailable.");
      return attachment(id);
    });
  }
  if (action === "link-check") {
    const source = members(topic).map((m) => m.getString("person"));
    return { warnings: linkTargets().map((t) => ({
      title: t.title,
      excluded: source.filter((id) => !t.memberIds.includes(id)),
      reverse: t.memberIds.filter((id) => !source.includes(id)),
    })) };
  }
  function mediaFor(row, media) {
    const files = media ? media.get(row.id) || [] : rows("media", "message={:id}", { id: row.id }, "stamp,id");
    return files.map((file) => ({
      ...(file.getString("kind") === "file" ? { name: file.getString("displayName"), size: file.getInt("bytes") } : {}),
      id: file.id, type: file.getString("kind"), width: file.getInt("width"), height: file.getInt("height"), duration: file.getInt("duration"), original: file.getString("original"),
      ...require(__hooks + "/previewTiers.js").fields(file), expired: !file.getString("original"),
    }));
  }
  function remixPreview(row, media) {
    if (!row.getString("canvasData")) return null;
    const key = "remix:" + row.id;
    const file = media ? media.get(key)?.[0] : one("media", "message={:key}", {key});
    if (!file?.getString("original")) return null;
    return {id:file.id, type:"remix", ...require(__hooks + "/previewTiers.js").fields(file),
      width:file.getInt("width"), height:file.getInt("height")};
  }
  function message(row, media, reactions) {
    const lease = JSON.parse(row.getString("canvasLease") || "null");
    const gifMedia = JSON.parse(row.getString("giphyMedia") || "[]");
    const previewId = row.getString("previewId");
    const previewPending = !!previewId && !row.getBool("linkPreview") &&
      Date.parse(row.getString("stamp")) + 15000 > Date.now();
    // User-sent links always have a request ID. Only the generated return
    // links omit it. Determine direction before redacting other users' IDs.
    const links = row.getString("deleted") ? [] : JSON.parse(row.getString("linkedTopics") || "[]");
    const attachments = links.map(id => {
      const link = attachment(id);
      return row.getString("clientRequestId") ? link : { ...link, backlink: true };
    });
    const grouped = {};
    if (!row.getString("deleted") && !row.getString("activity")) {
      const entries = reactions ? reactions.get(row.id) || [] : rows("message_reactions", "message={:id}", { id: row.id });
      for (const reaction of entries) {
        const emoji = reaction.getString("emoji");
        if (!grouped[emoji]) grouped[emoji] = { emoji, count: 0, mine: false };
        grouped[emoji].count++;
        if (reaction.getString("person") === me) grouped[emoji].mine = true;
      }
    }
    return {
      id: row.id,
      huddle_id: topic,
      gallery_root: row.getString("galleryRoot") || null,
      expiredAsset: row.getString("expiredAsset") || undefined,
      poll: row.getString("pollData") ? JSON.parse(row.getString("pollData")) : undefined,
      canvasPreview: remixPreview(row, media),
      canvas: JSON.parse(row.getString("canvasData") || "null"),
      editing: lease && lease.until > Date.now() ? { name:lease.name, until:lease.until } : null,
      body: row.getString("body"),
      linkPreview: previewPending || row.getBool("linkPreview") ? previewId || false : false,
      previewPending,
      attachments: row.getString("deleted") ? [] : attachments.concat(mediaFor(row, media), JSON.parse(row.getString("giphyIds") || "[]").map((id, i) => ({ type: "giphy", id, ...(gifMedia[i] || {}) }))),
      kind: row.getString("activity") ? "system" : "user",
      activity_type: row.getString("activity") || null,
      author_id: row.getString("author"),
      author_name: row.getString("authorName"),
      client_request_id: row.getString("author") === me ? row.getString("clientRequestId") || null : null,
      created_at: row.getString("stamp"),
      reply_to_message_id: row.getString("reply") || null,
      edited_at: row.getString("edited") || null,
      deleted_at: row.getString("deleted") || null,
      is_unread: !row.getString("activity") && row.getString("author") !== me && row.getInt("seq") > mine.getInt("readThrough"),
      reactions: Object.values(grouped),
    };
  }
  function checkUploadSize(uploads) {
    // Storage accounting includes generated previews. Only originals count toward the message limit.
    const maxBytes = 250 * 1048576;
    if (uploads.reduce((sum, file) => sum + file.getInt("bytes"), 0) > maxBytes) {
      const storage = db.newFilesystem();
      try {
        const total = uploads.reduce((sum, file) => sum + (file.getString("preview") || file.getString("instant")
          ? storage.attributes(file.baseFilesPath() + "/" + file.getString("original")).size
          : file.getInt("bytes")), 0);
        check(total <= maxBytes, "Attachments must total 250 MB or less per message.");
      } finally { storage.close(); }
    }
  }
  function canvas(row) {
    check(!row.getString("pollData"), "Polls cannot be remixed.");
    return require(__hooks + "/canvas.js")({db, row, action, input, thumbnail, me, name, check, checkUploadSize, one, notify, message});
  }
  if (action.startsWith("canvas-")) return canvas(getMessage(text(input.messageId)));
  if (action === "vote" || action === "end-poll") {
    const row = getMessage(text(input.messageId));
    check(row.getBool("pollOpen") && !row.getString("deleted"), "This poll is closed.");
    const poll = JSON.parse(row.getString("pollData"));
    if (action === "end-poll") {
      if (row.getString("author") !== me) throw new ForbiddenError("Only the creator can end this poll.");
      row.set("pollOpen",false);
      poll.ended = true;
    } else {
      const choices = input.choices;
      check(Array.isArray(choices) && choices.length <= (poll.multiple ? poll.answers.length : 1) &&
        new Set(choices).size === choices.length &&
        choices.every(i => Number.isInteger(i) && i >= 0 && i < poll.answers.length), "Invalid vote.");
      check(!choices.length || !poll.votes[me], "Retract your vote before voting again.");
      if (choices.length) poll.votes[me] = {name,choices};
      else delete poll.votes[me];
    }
    poll.revision++;
    row.set("pollData",JSON.stringify(poll));
    db.save(row);
    notify();
    return {poll};
  }
  if (action === "reaction-overview") {
    const target = interactionTarget(text(input.messageId));
    check(!target.getString("deleted") && !target.getString("activity"), "Reactions unavailable.");
    return rows("message_reactions", "message={:message}", { message: target.id }, "emoji").map((reaction) => {
      const member = profile(reaction.getString("person"));
      return { emoji: reaction.getString("emoji"), mine: reaction.getString("person") === me,
        member: member ? person(member) : { id: reaction.getString("person"), displayName: "Unknown member", tag: "", phoneNumber: "" } };
    });
  }
  if (action === "toggle-reaction") {
    const target = interactionTarget(text(input.messageId));
    check(!target.getString("deleted") && !target.getString("activity"), "Cannot react to this message.");
    const emoji = typeof input.emoji === "string" ? input.emoji : "";
    check(require(__hooks + "/emoji-catalog.js").includes(emoji), "Invalid emoji.");
    const existing = one("message_reactions", "message={:message} && person={:person} && emoji={:emoji}", { message: target.id, person: me, emoji });
    if (existing) db.delete(existing);
    else {
      save("message_reactions", null, { topic, message: target.id, person: me, emoji });
      const usage = one("reaction_usage", "person={:person} && emoji={:emoji}", { person: me, emoji });
      let recent = [];
      try { recent = JSON.parse(usage ? usage.getString("recentUses") || "[]" : "[]"); } catch (_) {}
      recent = recent.filter((time) => time >= Date.now() - 30 * 86400000);
      recent.push(Date.now());
      save("reaction_usage", usage, { person: me, emoji, uses: (usage ? usage.getInt("uses") : 0) + 1, recentUses: JSON.stringify(recent) });
    }
    notify();
    return message(target);
  }
  if (action === "link-snapshot") {
    const row = getMessage(text(input.messageId));
    const key = row.getString("previewId");
    if (!key || key !== input.key || !row.getBool("linkPreview") || row.getString("deleted")) return {};
    return require(__hooks + "/linkSnapshots.js").read(db,key) || {};
  }
  if (action === "media-canvas") {
    const row = getMessage(text(input.messageId));
    check(!row.getString("deleted") && row.getString("canvasData"),"Canvas unavailable.");
    return message(row,undefined,new Map());
  }
  if (action === "media-page") {
    // The topic/sequence and media/message indexes let us skip ordinary chat
    // messages without serializing their bodies, reactions or canvas layers.
    const before = input.before ?? h.getInt("sequence")+1;
    check(Number.isSafeInteger(before) && before > 0,"Invalid media cursor.");
    const limit = Number.isInteger(input.limit) && input.limit>0 ? Math.min(input.limit,16) : 16;
    function page(filter) {
      const gallery = filter === "gallery";
      const files = filter === "files";
      const condition = gallery
        ? "(m.canvasData!='' OR EXISTS (SELECT 1 FROM media f WHERE f.message=m.id AND f.kind IN ('photo','video') AND f.original!=''))"
        : files ? "EXISTS (SELECT 1 FROM media f WHERE f.message=m.id AND f.kind='file' AND f.original!='')"
        : filter === "gifs" ? "m.giphyIds!=''"
        : filter === "links" ? "(m.linkedTopics!='' OR m.body LIKE '%http://%' OR m.body LIKE '%https://%' OR m.body LIKE '%www.%')" : "";
      check(condition,"Invalid media filter.");
      const found = arrayOf(new DynamicModel({id:"",seq:0}));
      db.db().newQuery("SELECT m.id,m.seq FROM messages m WHERE m.topic={:topic} AND m.seq < {:before} "+
        "AND m.deleted='' AND m.activity='' AND "+condition+" ORDER BY m.seq DESC LIMIT {:size}")
        .bind({topic,before,size:limit+1}).all(found);
      const ids = Array.from(found).slice(0,limit).map(hit => hit.id);
      const records = groupRelated("messages","id",ids);
      const media = gallery || files ? groupRelated("media","message",
        gallery ? ids.concat(ids.map(id => "remix:"+id)) : ids,"stamp,id") : null;
      const items = [];
      let next = null;
      for (let i=0; i<ids.length; i++) {
        const row = records.get(ids[i])[0];
        const meta = {messageId:row.id,target:row.getString("galleryRoot") || row.id,createdAt:row.getString("stamp")};
        if (gallery && row.getString("canvasData")) {
          items.push({...meta,type:"remix",...remixPreview(row,media)});
        } else if (gallery || files) {
          for (const file of mediaFor(row,media)) {
            if (!file.expired && (files ? file.type==="file" : ["photo","video"].includes(file.type)))
              items.push({...meta,...file});
          }
        } else if (filter === "gifs") {
          const sources = JSON.parse(row.getString("giphyMedia") || "[]");
          JSON.parse(row.getString("giphyIds")).forEach((id,index) =>
            items.push({...meta,type:"giphy",id,...sources[index]}));
        } else {
          const body = row.getString("body");
          if (body) items.push({...meta,type:"text",body});
          for (const id of JSON.parse(row.getString("linkedTopics") || "[]"))
            items.push({...meta,...attachment(id)});
        }
        // Keep a message's attachments together even at the page boundary.
        if (items.length >= limit || i===limit-1) {
          if (i+1 < found.length) next = row.getInt("seq");
          break;
        }
      }
      return {items,next};
    }
    return input.filter === "previews" ? {gallery:page("gallery"),gifs:page("gifs")} : page(input.filter);
  }
  if (action === "message-search") {
    const query = text(input.query);
    check(query && query.length <= 256,"Enter a search up to 256 characters.");
    const before = input.before ?? h.getInt("sequence")+1;
    check(Number.isSafeInteger(before) && before > 0,"Invalid search cursor.");
    // Return identifiers only. Match literal text, never poll voters, preview images or deleted content.
    const hits = arrayOf(new DynamicModel({id:"",seq:0,total:0}));
    db.db().newQuery(`SELECT m.id,m.seq,count(*) OVER () AS total FROM messages m
      WHERE m.topic={:topic} AND m.seq < {:before} AND m.activity='' AND m.deleted=''
        AND ({:pins}=0 OR m.pinSequence>0)
        AND (instr(lower(m.body),lower({:query})) OR
          (m.pollData!='' AND EXISTS (SELECT 1 FROM json_each(NULLIF(m.pollData,''),'$.answers') a
            WHERE instr(lower(json_extract(a.value,'$.text')),lower({:query})))) OR
          EXISTS (SELECT 1 FROM media f WHERE f.message=m.id AND f.kind='file'
            AND instr(lower(f.displayName),lower({:query}))) OR
          (m.previewId!='' AND EXISTS (SELECT 1 FROM link_preview_cache p WHERE p.key=m.previewId
            AND instr(lower(json_extract(NULLIF(p.payload,''),'$.preview.title')),lower({:query})))))
      ORDER BY m.seq DESC LIMIT 250`).bind({topic,before,query,pins:input.pins === true ? 1 : 0}).all(hits);
    return {ids:Array.from(hits,hit => hit.id),total:hits[0]?.total || 0,
      next:hits.length && hits[0].total > hits.length ? hits[hits.length-1].seq : null};
  }
  if (action === "message-window") {
    const target = getMessage(text(input.messageId));
    const seq = target.getInt("seq");
    const direction = input.direction || "around";
    check(["around","older","newer"].includes(direction),"Invalid history direction.");
    // Keep the same descending order as the normal page until serialization.
    const after = direction === "older" ? [] : Array.from(rows("messages",
      "topic={:topic} && seq > {:seq}",{topic,seq},"seq",direction === "around" ? 25 : 50)).reverse();
    const prior = direction === "newer" ? [] : Array.from(rows("messages",
      "topic={:topic} && seq < {:seq}",{topic,seq},"-seq",direction === "around" ? 25 : 50));
    const page = after.concat(direction === "around" ? [target] : [],prior);
    if (!page.length) return {messages:[],older:false,newer:false};
    // A gallery is one visible message. Never split one across two windows.
    const first = page[page.length-1];
    const last = page[0];
    if (first.getString("galleryRoot")) {
      const root = getMessage(first.getString("galleryRoot"));
      page.push(...rows("messages","topic={:topic} && seq >= {:start} && seq < {:end}",
        {topic,start:root.getInt("seq"),end:first.getInt("seq")},"-seq"));
    }
    const tail = rows("messages","topic={:topic} && galleryRoot={:root} && seq > {:seq}",
      {topic,root:last.getString("galleryRoot") || last.id,seq:last.getInt("seq")},"-seq");
    page.unshift(...tail);
    return {older:page[page.length-1].getInt("seq")>1,newer:page[0].getInt("seq")<h.getInt("sequence"),
      messages:serializePage(page)};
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
    // Copy before reversing. Reversing a Go-backed slice can duplicate records.
    const page = Array.from(rows("messages", "topic={:topic} && seq < {:before}", { topic, before }, "-seq", limit));
    return serializePage(page);
  }
  function serializePage(page) {
    const visibleIds = page.filter(row => !row.getString("deleted") && !row.getString("activity")).map(row => row.id);
    const remixIds = page.filter(row => row.getString("canvasData")).map(row => "remix:" + row.id);
    const media = groupRelated("media", "message", visibleIds.concat(remixIds), "stamp,id");
    const reactions = groupRelated("message_reactions", "message", visibleIds);
    // The last (oldest) row is a pagination sentinel and may be discarded.
    // Return small excerpts for older replies in this same response.
    const displayed = new Set(page.slice(0, -1).map(row => row.id));
    const missing = [...new Set(page.map(row => row.getString("reply")).filter(id => id && !displayed.has(id)))];
    const originals = groupRelated("messages", "id", missing);
    const files = groupRelated("media", "message", missing, "stamp,id");
    return page.reverse().map(row => {
      const result = message(row, media, reactions);
      const id = result.reply_to_message_id;
      if (!id || displayed.has(id) || result.deleted_at) return result;
      const source = originals.get(id)?.[0];
      result.reply_preview = null;
      if (source && source.getString("topic") === topic) {
        const original = message(source, files, new Map());
        result.reply_preview = original.deleted_at ? { isDeleted: true } : {
          authorName: original.author_name, body: original.body.slice(0, 256),
          expiredAsset: original.expiredAsset,
          hasCanvas: !!original.canvas?.length,
          attachments: original.attachments.map(({ type, title, id, name }) => ({ type, title, id, name })),
        };
      }
      return result;
    });
  }
  if (action === "send") {
    const body = text(input.body);
    let reply = text(input.replyToMessageId);
    const clientRequestId = text(input.clientRequestId);
    check(!clientRequestId || /^[a-zA-Z0-9-]{1,64}$/.test(clientRequestId), "Invalid message request identifier.");
    if (clientRequestId) {
      const existing = one("messages", "author={:me} && clientRequestId={:request}", { me, request: clientRequestId });
      if (existing) {
        check(existing.getString("topic") === topic, "Message request identifier already used.");
        return { ...message(existing), already_sent: true };
      }
    }
    if (reply) {
      const target = interactionTarget(reply);
      check(!target.getString("deleted"), "Cannot reply to a deleted message.");
      reply = target.id;
    }
    if (input.poll !== undefined) {
      check(body && body.length <= 300 && !thumbnail && input.layers === undefined && !input.linkPreview &&
        !input.mediaIds?.length && !input.giphyIds?.length && !input.linkedTopics?.length,
        "Send a poll separately with a question up to 300 characters.");
      const {answers,multiple} = input.poll || {};
      check(typeof multiple === "boolean" && Array.isArray(answers) && answers.length >= 2 && answers.length <= 10,
        "Add 2 to 10 answers.");
      const options = answers.map(answer => {
        const label = text(answer?.text), emoji = text(answer?.emoji);
        check(label && label.length <= 100 && (!emoji || require(__hooks + "/emoji-catalog.js").includes(emoji)),
          "Invalid poll answer.");
        return {text:label,emoji};
      });
      const row = append(body,"",reply,clientRequestId);
      row.set("pollOpen",true);
      row.set("pollData",JSON.stringify({answers:options,multiple,votes:{},ended:false,revision:0}));
      db.save(row);
      notify();
      return message(row);
    }
    if (thumbnail || input.layers !== undefined) {
      check(thumbnail && clientRequestId && !body && !input.mediaIds?.length && !input.giphyIds?.length &&
        !input.linkedTopics?.length, "Send a canvas as a separate message with a preview.");
      // The insert, layer bindings and preview commit together or all roll back.
      return canvas(append("", "", reply, clientRequestId));
    }
    const targets = linkTargets();
    const giphyIds = input.giphyIds ?? [];
    const sources = input.giphyMedia ?? [];
    check(Array.isArray(sources) && (!sources.length || sources.length === giphyIds.length), "Invalid GIF sources.");
    check(Array.isArray(giphyIds) && giphyIds.length <= 30 && giphyIds.every(id => typeof id === "string" && /^[a-zA-Z0-9]{1,80}$/.test(id)), "Invalid GIPHY attachments.");
    const gifMedia = sources.map((source, i) => {
      const valid = value => typeof value === "string" && value.length <= 2048 &&
        /^https:\/\/media\d*\.giphy\.com\/media\/[^\s\\#]+$/.test(value) &&
        value.split("?")[0].includes("/" + giphyIds[i] + "/");
      check(source && valid(source.url) && valid(source.poster), "Invalid GIF URL.");
      const media = { url: source.url, poster: source.poster };
      if (source.originalUrl != null) {
        check(valid(source.originalUrl), "Invalid original GIF URL.");
        media.originalUrl = source.originalUrl;
      }
      if (Number.isFinite(source.ratio) && source.ratio > 0) media.ratio = source.ratio;
      return media;
    });
    const media = input.mediaIds ?? [];
    check(Array.isArray(media) && media.length <= 30, "Choose up to 30 files per message.");
    check(new Set(media.map(text)).size === media.length, "Invalid media attachments.");
    const uploads = media.map((id) => {
      const file = one("media", "id={:id} && owner={:me} && topic={:topic} && message=''", {id:text(id),me,topic});
      check(file && file.getString("original"), "Upload unavailable.");
      return file;
    });
    checkUploadSize(uploads);
    check(media.length + giphyIds.length <= 30, "Choose up to 30 files per message.");
    check((body || targets.length || uploads.length || giphyIds.length) && body.length <= 12000, "Enter a message up to 12000 characters.");
    check((!targets.length && !uploads.length && !giphyIds.length) || clientRequestId, "Missing message request identifier.");
    const row = append(body, "", reply, clientRequestId, targets.map((t) => t.id));
    if (body && input.linkPreview) require(__hooks + "/linkSnapshots.js").bind(db,row,input.linkPreview,me);
    if (giphyIds.length) {
      row.set("giphyIds", JSON.stringify(giphyIds));
      if (gifMedia.length) row.set("giphyMedia", JSON.stringify(gifMedia));
      require(__hooks + "/mediaCleanup.js").setAsset(row);
      db.save(row);
    }
    if (uploads.length && !body && !reply && !targets.length && !uploads.some(file => file.getString("kind") === "file")) {
      const prior = one("messages", "topic={:topic} && seq={:seq} && author={:me} && body='' && deleted='' && reply='' && activity='' && linkedTopics=''",
        {topic, seq:row.getInt("seq") - 1, me});
      if (prior && !prior.getString("canvasData") && !(JSON.parse(prior.getString("canvasLease") || "null")?.until > Date.now()) && prior.getString("stamp").slice(0,16) === row.getString("stamp").slice(0,16) &&
          one("media", "message={:id}", {id:prior.id}) && !one("media", "message={:id} && kind='file'", {id:prior.id})) {
        row.set("galleryRoot", prior.getString("galleryRoot") || prior.id);
        db.save(row);
      }
    }
    for (const file of uploads) {
      file.set("message", row.id);
      db.save(file);
    }
    if (giphyIds.length) require(__hooks + "/mediaCleanup.js").enforce(db,row.id);
    notify();
    for (const t of targets) {
      const destination = db.findRecordById("huddles", t.id);
      append("", "", "", "", [topic], destination);
      notify(destination);
    }
    return message(row);
  }
  if (action === "pin-message") {
    // Older clients omit the ID to unpin the most recent message.
    const id = text(input.messageId);
    const pin = !!id && input.pinned !== false;
    const target = interactionTarget(id || h.getString("pinnedMessage"));
    check(!target.getString("deleted") && !target.getString("activity") && !target.getString("pollData"),
      "Cannot pin this message.");
    if (pin === !!target.getInt("pinSequence")) return {pinnedMessages:pinnedMessages(topic)};
    target.set("pinSequence",pin ? h.getInt("sequence")+1 : 0);
    db.save(target);
    const pins = pinnedMessages(topic);
    h.set("pinnedMessage",pins[0]?.id || "");
    activity(pin ? "message_pinned" : "message_unpinned",pin ? "pinned a message" : "unpinned a message");
    notify();
    return {pinnedMessages:pins};
  }
  if (action === "edit" || action === "delete-message") {
    const row = interactionTarget(text(input.messageId));
    if (row.getString("author") !== me || row.getString("activity"))
      throw new ForbiddenError("Only the author can change this message.");
    check(!row.getString("deleted"), "Message already deleted.");
    const preview = one("media", "message={:key}", {key:"remix:"+row.id});
    if (preview) db.delete(preview);
    if (action === "edit") {
      check(!row.getString("pollData"),"Polls cannot be edited.");
      check(!(JSON.parse(row.getString("canvasLease") || "null")?.until > Date.now()), "Canvas editing is in progress.");
      check(row.getString("body"), "Cannot edit a media-only message.");
      const body = text(input.body);
      check(body && body.length <= 12000, "Enter a message up to 12000 characters.");
      const firstUrl = value => value.match(/\b(?:https?:\/\/|www\.)[^\s<>"]+/i)?.[0]?.replace(/[.,!?;:'”’…]+$/,"");
      if (firstUrl(row.getString("body")) !== firstUrl(body)) require(__hooks + "/linkSnapshots.js").detach(db,row);
      row.set("body", body);
      row.set("edited", now());
      row.set("canvasRevision", row.getInt("canvasRevision")+1);
      row.set("canvasLease", "");
    } else {
      for (const file of rows("media", "message={:id}", {id:"canvas:"+row.id})) db.delete(file);
      require(__hooks + "/linkSnapshots.js").detach(db,row);
      row.set("canvasData", "");
      row.set("giphyIds","");
      row.set("giphyMedia","");
      require(__hooks + "/mediaCleanup.js").setAsset(row);
      row.set("canvasLease", "");
      for (const part of rows("messages", "topic={:topic} && galleryRoot={:root} && author={:me}", {topic, root:row.id, me})) {
        for (const file of rows("media", "message={:id}", {id:part.id})) db.delete(file);
        part.set("giphyIds","");
        part.set("giphyMedia","");
        require(__hooks + "/mediaCleanup.js").setAsset(part);
        part.set("deleted", now());
        db.save(part);
      }
      row.set("pollOpen",false);
      row.set("pollData","");
      row.set("body", "");
      row.set("deleted", now());
      for (const file of rows("media", "message={:id}", {id:row.id})) db.delete(file);
      for (const reaction of rows("message_reactions", "message={:id}", { id: row.id })) db.delete(reaction);
      row.set("pinSequence",0);
    }
    db.save(row);
    if (action === "delete-message" && h.getString("pinnedMessage") === row.id)
      h.set("pinnedMessage",pinnedMessages(topic)[0]?.id || "");
    notify();
    return message(row);
  }
  throw new BadRequestError("Unknown action.");
};
