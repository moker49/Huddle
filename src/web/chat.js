import { connectionService } from "../services/connectionService.js";
import { messageService as messages } from "../services/messageService.js";
import { topicService as topics } from "../services/topicService.js";
import {
  formatMessageDay,
  formatMessageTimestamp,
  getMessageDayKey,
} from "../features/messages/messageDates.js";
import { groupMessages } from "../features/messages/messageGrouping.js";
import { getConnectionDisplayName } from "../models/connectionDisplay.js";
import { copyText } from "./clipboard.js";
import { refreshUnreadBadge } from "../services/unreadBadge.js";
import { onDataUpdate } from "../services/pocketbase.js";
import { createOptimisticOutbox } from "../services/optimisticOutbox.js";
import { openEmojiPicker } from "./emojiPicker.js";
import { app, avatar, button, confirmDialog, dismissOnBackdrop, editTextDialog, el, header, icon, personCard, report, showDialog, tool } from "./ui.js";

const outbox = createOptimisticOutbox((input) => messages.createMessage(input));
const keyboardHeights = new Map();

export async function chat({ user, go, signal, connections }, topic) {
  const id = topic.id;
  async function clearNotification() {
    if (document.hidden || !("serviceWorker" in navigator)) return;
    const registration = await navigator.serviceWorker.getRegistration("/");
    for (const notification of (await registration?.getNotifications({ tag: `huddle-${id}` })) || []) notification.close();
  }
  clearNotification().catch(() => { });
  const thread = el("div", "thread");
  let scrollingToBottom = false;
  const scrollBottom = tool("Scroll to bottom", "chevron-down", () => {
    scrollingToBottom = true;
    scrollBottom.classList.remove("visible");
    scrollBottom.tabIndex = -1;
    thread.scrollTo({ top: thread.scrollHeight, behavior: "smooth" });
  });
  scrollBottom.classList.add("scroll-bottom-fab");
  scrollBottom.tabIndex = -1;
  let lastScrollTop = 0;
  thread.addEventListener("scroll", () => {
    const current = thread.scrollTop;
    const away = thread.scrollHeight - current - thread.clientHeight > (thread.clientHeight / 3);
    if (!away || current < lastScrollTop) scrollingToBottom = false;
    const show = !scrollingToBottom && current > lastScrollTop && away;
    if (current !== lastScrollTop || !away) {
      scrollBottom.classList.toggle("visible", show);
      scrollBottom.tabIndex = show ? 0 : -1;
    }
    lastScrollTop = current;
  }, { passive: true });
  const pendingReactions = new Map();
  const pendingEdits = new Map();
  let pendingPin = false;
  const text = el("textarea", "");
  text.rows = 1;
  text.placeholder = text.ariaLabel = "Message";
  text.value = await messages.getDraft(id);
  if (signal.aborted) return;
  const context = el("div", "row");
  const pin = el("div", "pin");
  let reply,
    highlightedMessageId,
    pinned = topic.pinnedMessageId,
    initialUnreadId,
    version = 0,
    limit = 50,
    lastPage,
    renderedPage;
  const send = tool("Send", "send", () => {
    if (!text.value.trim()) return;
    const body = text.value;
    const replyToMessageId = reply;
    text.value = "";
    resizeComposer();
    messages.clearDraft(id).catch(report);
    reply = undefined;
    context.replaceChildren();
    outbox.enqueue(user.id, { topicId: id, body: body.trim(), simulateFailure: body === "$#@", authorId: user.id, authorName: user.displayName, authorAvatarUrl: user.avatarUrl, replyToMessageId });
    thread.scrollTop = thread.scrollHeight;
  });
  send.classList.add("primary");
  // Keep the focused composer active during a touch or mouse press.
  send.addEventListener("pointerdown", (event) => {
    if (document.activeElement === text) event.preventDefault();
  });
  function resizeComposer() {
    text.style.height = "auto";
    text.style.height = `${text.scrollHeight}px`;
  }
  text.oninput = () => {
    resizeComposer();
    messages.saveDraft(id, text.value).catch(report);
  };

  function actions(m) {
    const dialog = el("dialog", "bottom-sheet");
    dialog.setAttribute("aria-label", "Message actions");
    const reactions = el("div", "reaction-shortcuts");
    const common = el("div", "huddle-group");
    const own = el("div", "huddle-group");
    dialog.append(el("div", "sheet-handle"), reactions, common);
    if (m.authorId === user.id) dialog.append(own);
    dialog.onclose = () => dialog.remove();
    dismissOnBackdrop(dialog);
    app.append(dialog);
    dialog.showModal();
    function react(emoji) { toggleReaction(m, emoji); }
    function drawShortcuts(favorites = []) {
      if (!dialog.open) return;
      reactions.replaceChildren();
      const defaults = ["❤️", "😂", "😭", "🔥", "👀", "💀"];
      for (const emoji of [...new Set([...favorites, ...defaults])].slice(0, 6)) {
        const option = button(emoji, async () => { dialog.close(); await react(emoji); }, null, "reaction-shortcut");
        option.setAttribute("aria-label", "React " + emoji);
        reactions.append(option);
      }
      const more = tool("Choose another reaction", "emoticon-plus", () => {
        dialog.close();
        return openEmojiPicker(react, signal);
      });
      more.classList.add("reaction-more");
      reactions.append(more);
    }
    drawShortcuts();
    messages.reactionFavorites().then(drawShortcuts).catch(() => { });
    const action = (label, glyph, fn) =>
      (label === "Edit" || label === "Delete" ? own : common).append(
        button(
          label,
          async () => {
            dialog.close();
            await fn();
          },
          glyph,
          label === "Delete" ? "item sheet-action danger" : "item sheet-action",
        ),
      );
    action("Reply", "reply", () => {
      reply = m.id;
      const cancel = tool("Cancel reply", "close", () => {
        reply = undefined;
        context.replaceChildren();
      });
      cancel.addEventListener("pointerdown", (event) => {
        if (document.activeElement === text) event.preventDefault();
      });
      context.replaceChildren(
        el("div", "reply-preview reply-compose grow", el("span", "reply-arrow", icon("subdirectory-arrow-right")), el("strong", "", m.authorName), el("span", "reply-excerpt", m.body)),
        cancel,
      );
      text.focus();
    });
    action("Copy", "content-duplicate", async () => {
      if (await copyText(m.body)) return;
      const field = el("textarea", "");
      field.value = m.body;
      field.readOnly = true;
      field.rows = 5;
      field.ariaLabel = "Message text to copy";
      showDialog("Copy message", el("p", "", "Select and copy the message text."), field);
      field.focus();
      field.select();
    });
    action(pinned === m.id ? "Unpin" : "Pin", "pin", async () => {
      const next = pinned === m.id ? undefined : m.id;
      const previous = pinned;
      pinned = next;
      pendingPin = true;
      if (lastPage) renderPage(lastPage);
      try { await topics.setPinnedMessage(id, next); }
      catch (error) { pinned = previous; report(error); }
      finally { pendingPin = false; if (!signal.aborted) load().catch(report); }
    });
    if (m.authorId === user.id) {
      action("Edit", "pencil", async () => {
        const body = await editTextDialog("Edit message", m.body);
        if (body == null || body === m.body) return;
        pendingEdits.set(m.id, { body: body.trim(), editedAt: new Date().toISOString() });
        if (lastPage) renderPage(lastPage);
        try { await messages.updateMessage(m.id, body, id); }
        catch (error) { report(error); }
        finally { pendingEdits.delete(m.id); if (!signal.aborted) load().catch(report); }
      });
      action("Delete", "delete", async () => {
        if (!(await confirmDialog("Delete message?", "Delete this message?", "Delete"))) return;
        pendingEdits.set(m.id, { isDeleted: true });
        if (lastPage) renderPage(lastPage);
        try { await messages.deleteMessage(m.id, id); }
        catch (error) { report(error); }
        finally { pendingEdits.delete(m.id); if (!signal.aborted) load().catch(report); }
      });
    }
  }

  function attachMessageActions(bubble, message) {
    let timer, start, opened = false;
    const cancel = () => { clearTimeout(timer); timer = undefined; };
    bubble.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      cancel(); opened = false;
      start = { x: event.clientX, y: event.clientY };
      timer = setTimeout(() => {
        timer = undefined;
        if (signal.aborted || !bubble.isConnected) return;
        opened = true;
        actions(message);
      }, 500);
    });
    bubble.addEventListener("pointermove", (event) => {
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) cancel();
    });
    for (const name of ["pointerup", "pointercancel", "pointerleave"]) bubble.addEventListener(name, cancel);
    bubble.addEventListener("contextmenu", (event) => {
      event.preventDefault(); cancel();
      if (!opened) { opened = true; actions(message); }
    });
    bubble.addEventListener("click", (event) => {
      if (event.detail === 0 && !opened) actions(message);
      opened = false;
    });
  }

  function applyReactionToggle(reactions, emoji) {
    const next = reactions.map((reaction) => ({ ...reaction }));
    const index = next.findIndex((reaction) => reaction.emoji === emoji);
    if (index < 0) next.push({ emoji, count: 1, mine: true });
    else if (next[index].mine) {
      next[index].count--;
      next[index].mine = false;
      if (!next[index].count) next.splice(index, 1);
    } else {
      next[index].count++;
      next[index].mine = true;
    }
    return next;
  }
  function renderReactions(entry, message, reactions) {
    entry.querySelector(":scope > .reaction-bar")?.remove();
    if (!reactions.length) return;
    const bar = el("div", "reaction-bar");
    for (const reaction of reactions) {
      const chip = button(reaction.emoji, () => toggleReaction(message, reaction.emoji), null, "reaction-chip");
      if (reaction.count > 1) chip.append(el("span", "", String(reaction.count)));
      chip.setAttribute("aria-pressed", String(reaction.mine));
      chip.setAttribute("aria-label", `${reaction.emoji}, ${reaction.count} reactions`);
      attachReactionOverview(chip, message);
      bar.append(chip);
    }
    entry.append(bar);
  }
  function updateOptimisticReactions(messageId, state) {
    state.reactions = state.queue.reduce(applyReactionToggle, state.confirmed);
    const entry = document.getElementById("msg-" + messageId)?.closest(".message-entry");
    if (entry) renderReactions(entry, state.message, state.reactions);
  }
  function toggleReaction(message, emoji) {
    let state = pendingReactions.get(message.id);
    if (!state) {
      state = { message, confirmed: message.reactions || [], queue: [], running: false };
      pendingReactions.set(message.id, state);
    }
    state.queue.push(emoji);
    updateOptimisticReactions(message.id, state);
    if (!state.running) processReactionQueue(message.id, state);
  }
  async function processReactionQueue(messageId, state) {
    state.running = true;
    while (state.queue.length && !signal.aborted) {
      const emoji = state.queue[0];
      try {
        const updated = await messages.toggleReaction(id, messageId, emoji);
        state.confirmed = updated.reactions;
      } catch (error) { if (!signal.aborted) report(error); }
      state.queue.shift();
      if (!signal.aborted) updateOptimisticReactions(messageId, state);
    }
    pendingReactions.delete(messageId);
    if (!signal.aborted) load().catch(report);
  }

  async function showReactionOverview(message) {
    const entries = await messages.reactionOverview(id, message.id);
    if (signal.aborted) return;
    const sheet = el("dialog", "bottom-sheet reaction-overview");
    sheet.setAttribute("aria-label", "Reaction overview");
    const summary = new Map();
    for (const entry of entries) {
      const item = summary.get(entry.emoji) || { count: 0, mine: false };
      item.count++;
      item.mine ||= entry.mine;
      summary.set(entry.emoji, item);
    }
    const counts = el("div", "reaction-overview-summary");
    const list = el("div", "reaction-overview-list");
    let selectedEmoji = null;
    function drawMembers() {
      list.replaceChildren();
      for (const entry of entries) {
        if (selectedEmoji && entry.emoji !== selectedEmoji) continue;
        list.append(el("div", "row reaction-member", avatar(entry.member), el("span", "grow", getConnectionDisplayName(entry.member)), el("span", "reaction-member-emoji", entry.emoji)));
      }
      if (!entries.length) list.append(el("p", "center", "No reactions"));
    }
    for (const [emoji, item] of summary) {
      const card = button("", () => {
        selectedEmoji = selectedEmoji === emoji ? null : emoji;
        for (const child of counts.children) child.setAttribute("aria-pressed", String(child.dataset.emoji === selectedEmoji));
        drawMembers();
      }, null, "reaction-overview-total");
      card.dataset.emoji = emoji;
      card.setAttribute("aria-label", `${emoji}, ${item.count} reactions`);
      card.setAttribute("aria-pressed", "false");
      card.append(emoji, el("span", item.mine ? "reaction-count-mine" : "", String(item.count)));
      counts.append(card);
    }
    drawMembers();
    sheet.append(el("div", "sheet-handle"), counts, el("hr", "reaction-overview-divider"), list);
    sheet.onclose = () => sheet.remove();
    dismissOnBackdrop(sheet);
    app.append(sheet);
    sheet.showModal();
  }

  function attachReactionOverview(chip, message) {
    let timer, start, suppress = false;
    const cancel = () => { clearTimeout(timer); timer = undefined; };
    chip.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      cancel(); suppress = false; start = { x: event.clientX, y: event.clientY };
      timer = setTimeout(() => {
        timer = undefined;
        if (signal.aborted || !chip.isConnected) return;
        suppress = true;
        showReactionOverview(message).catch(report);
      }, 500);
    });
    chip.addEventListener("pointermove", (event) => {
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) cancel();
    });
    for (const name of ["pointerup", "pointercancel", "pointerleave"]) chip.addEventListener(name, cancel);
    chip.addEventListener("contextmenu", (event) => {
      event.preventDefault(); cancel();
      if (!suppress) { suppress = true; showReactionOverview(message).catch(report); }
    });
    chip.addEventListener("click", (event) => {
      if (suppress) { event.preventDefault(); event.stopImmediatePropagation(); suppress = false; }
    }, true);
  }

  async function jump(target, highlight = true) {
    if (highlight) {
      highlightedMessageId = target;
      thread.querySelectorAll(".message-highlight").forEach((message) => message.classList.remove("message-highlight"));
    }
    let node = document.getElementById("msg-" + target);
    while (!node) {
      const page = await messages.listMessagePage(id, { limit });
      if (signal.aborted || (highlight && highlightedMessageId !== target)) return;
      if (!page.hasOlderMessages) throw Error("Original message unavailable.");
      limit += 50;
      await load(false, true);
      if (signal.aborted) return;
      node = document.getElementById("msg-" + target);
    }
    if (highlight && highlightedMessageId !== target) return;
    node.scrollIntoView({ block: "center", behavior: "smooth" });
    if (highlight) node.classList.add("message-highlight");
  }

  async function load(initial = false, older = false) {
    const request = ++version;
    let page = await messages.listMessagePage(id, { limit });
    if (initial && !initialUnreadId && (topic.unreadCount || page.messages.some((message) => message.isUnread))) {
      while (page.hasOlderMessages && (page.messages.findIndex((message) => message.isUnread) <= 0)) {
        limit += 50;
        page = await messages.listMessagePage(id, { limit });
        if (signal.aborted || request !== version) return;
      }
      initialUnreadId = page.messages.find((message) => message.isUnread)?.id;
    }
    if (signal.aborted || request !== version) return;
    lastPage = page;
    renderPage(page, older);
    if (thread.isConnected && !document.hidden && page.messages.some((message) => message.isUnread)) {
      if (page.messages.length) await topics.markTopicRead(id, page.messages.at(-1).id);
      topic.unreadCount = 0;
      refreshUnreadBadge();
    }
  }
  function renderPage(sourcePage, older = false) {
    const page = { ...sourcePage, messages: outbox.merge(user.id, id, sourcePage.messages).map((message) => ({ ...message, ...pendingEdits.get(message.id) })) };
    const byId = new Map(page.messages.map((m) => [m.id, m]));
    pin.replaceChildren();
    if (pinned)
      pin.append(button(byId.get(pinned)?.body || "Pinned message", () => jump(pinned, false), "pin"));
    // Read receipts and subscription startup often return the same visible messages.
    const unreadIndex = initialUnreadId ? page.messages.findIndex((message) => message.id === initialUnreadId) : -1;
    const displayMessages = page.messages.map((message, index) => ({
      ...message,
      isUnread: unreadIndex < 0 ? message.isUnread : index >= unreadIndex,
      reactions: pendingReactions.get(message.id)?.reactions ?? message.reactions,
    }));
    const snapshot = JSON.stringify([page.hasOlderMessages, displayMessages]);
    if (snapshot === renderedPage) return;
    const contentNodes = document.createDocumentFragment();
    if (page.hasOlderMessages)
      contentNodes.append(
        button(
          "Older messages",
          () => {
            limit += 50;
            return load(false, true);
          },
          "chevron-up",
        ),
      );
    if (!page.messages.length) contentNodes.append(el("p", "center", "Start the conversation"));
    let day, boundary;
    for (const group of groupMessages(displayMessages)) {
      const first = group.messages[0];
      if (day !== getMessageDayKey(first.createdAt)) {
        day = getMessageDayKey(first.createdAt);
        contentNodes.append(el("div", "date-divider", el("span", "", formatMessageDay(first.createdAt))));
      }
      if (!boundary && first.isUnread) {
        boundary = el("div", "unread-divider", el("span", "", "Unread"));
        contentNodes.append(boundary);
      }
      if (first.kind === "system") {
        contentNodes.append(el("small", "center system-message", first.body));
        continue;
      }
      const own = first.authorId === user.id;
      const block = el("article", "chat-message-group");
      const person = own
        ? user
        : (connections.find((c) => c.id === first.authorId) ?? {
          id: first.authorId,
          displayName: first.authorName,
          tag: "",
          phoneNumber: "",
          avatarUrl: first.authorAvatarUrl,
        });
      const openPerson = () => personCard(person, go);
      const portrait = button("", openPerson, null, "message-avatar");
      portrait.setAttribute("aria-label", first.authorName);
      portrait.append(avatar(person));
      const author = button(first.authorName, openPerson, null, "author");
      const messageList = el("div", "message-list");
      const content = el("div", "message-content", el("div", "row message-heading", author, el("small", "message-timestamp", formatMessageTimestamp(first.createdAt))), messageList);
      block.append(portrait, content);
      for (const m of group.messages) {
        const entry = el("div", "message-entry");
        const bubble = button("", () => { }, null, "bubble");
        bubble.id = "msg-" + m.id;
        if (m.id === highlightedMessageId) bubble.classList.add("message-highlight");
        bubble.disabled = m.isDeleted || m.status === "sending" || m.status === "failed";
        if (!bubble.disabled) attachMessageActions(bubble, m);
        if (m.replyToMessageId && !m.isDeleted) {
          const original = byId.get(m.replyToMessageId);
          const preview = button("", () => jump(m.replyToMessageId), null, "reply-preview");
          function updatePreview(source) {
            preview.replaceChildren(el("span", "reply-arrow", icon("subdirectory-arrow-right")),
              source && !source.isDeleted ? el("strong", "", source.authorName) : null,
              el("span", "reply-excerpt", source ? (source.isDeleted ? "Message deleted" : source.body) : "Original message unavailable"));
          }
          updatePreview(original);
          if (!original) messages.listMessageSegment(id, m.replyToMessageId, 1).then((items) => {
            if (!signal.aborted && preview.isConnected) updatePreview(items.find((item) => item.id === m.replyToMessageId));
          }).catch(() => { });
          entry.append(preview);
        }
        bubble.append(m.isDeleted ? "Message deleted" : m.body);
        if (m.editedAt && !m.isDeleted) bubble.append(el("small", "", "Edited"));
        entry.append(bubble);
        if (m.status === "failed") {
          if (m.clientRequestId) entry.append(el("div", "row message-send-status", icon("subdirectory-arrow-right"), button("Try again", () => outbox.retry(m.id), null, "message-send-retry")));
          else entry.append(el("div", "row message-send-status", el("small", "", "Older message: retry unavailable"), button("Copy text", async () => {
            if (!(await copyText(m.body))) throw Error("Could not copy message text.");
          }, null, "message-send-retry")));
        }
        if (!m.isDeleted && !m.status) renderReactions(entry, m, pendingReactions.get(m.id)?.reactions || m.reactions || []);
        messageList.append(entry);
      }
      contentNodes.append(block);
    }
    const gap = thread.scrollHeight - thread.scrollTop;
    const follow = !older && gap - thread.clientHeight <= 1;
    const top = thread.getBoundingClientRect().top;
    const anchor = !follow && Array.from(thread.querySelectorAll(".bubble")).find(
      (node) => node.getBoundingClientRect().bottom > top,
    );
    const offset = anchor && anchor.getBoundingClientRect().top;
    thread.replaceChildren(contentNodes);
    renderedPage = snapshot;
    const replacement = anchor && document.getElementById(anchor.id);
    if (follow) thread.scrollTop = thread.scrollHeight;
    else if (replacement) {
      const delta = replacement.getBoundingClientRect().top - offset;
      if (delta) thread.scrollTop += delta;
    } else if (older) thread.scrollTop = thread.scrollHeight - gap;
  }
  const stopOutbox = outbox.subscribe(() => { if (!signal.aborted && lastPage) renderPage(lastPage); });
  signal.addEventListener("abort", stopOutbox, { once: true });

  await load(true);
  if (signal.aborted) return;
  const viewport = window.visualViewport;
  let width = window.innerWidth;
  let fullHeight = viewport?.height ?? window.innerHeight;
  let previousCovered = 0;
  const sheet = el("section", "attachment-sheet",
    el("div", "sheet-handle"),
    el("div", "attachment-options",
      ...[["Photo", "image"], ["Huddle", "forum"]].map(([label, glyph]) => {
        const option = el("button", "", icon(glyph), label);
        option.disabled = true;
        return option;
      }),
    ),
  );
  sheet.id = "attachment-sheet";
  sheet.setAttribute("aria-label", "Attachments");
  sheet.hidden = true;
  let pendingHeight = 0;
  let keyboardTimer;
  function setAttachments(open, waitForKeyboard = false) {
    const atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight <= 1;
    clearTimeout(keyboardTimer);
    // Keep the original target while intermediate keyboard frames update the cache.
    pendingHeight = waitForKeyboard && viewport
      ? sheet.getBoundingClientRect().height + Math.max(0, fullHeight - viewport.height)
      : 0;
    if (pendingHeight) {
      // A hardware keyboard or blocked focus may never resize the viewport.
      keyboardTimer = setTimeout(() => setAttachments(false), 650);
    }
    sheet.hidden = !open && !pendingHeight;
    sheet.inert = !open;
    attach.setAttribute("aria-expanded", String(open));
    attach.title = attach.ariaLabel = open ? "Close attachments" : "Add attachment";
    if (open) text.blur();
    sizeAttachments();
    if (atBottom) thread.scrollTop = thread.scrollHeight;
  }
  function sizeAttachments() {
    const visible = viewport?.height ?? window.innerHeight;
    if (width !== window.innerWidth) {
      width = window.innerWidth;
      fullHeight = visible;
    }
    if (document.activeElement !== text && sheet.hidden) fullHeight = visible;
    const covered = Math.max(0, fullHeight - visible);
    if (document.activeElement === text && covered > 100 && covered >= previousCovered) {
      keyboardHeights.set(width, covered);
    }
    previousCovered = covered;
    if (sheet.hidden) return;
    const target = pendingHeight || keyboardHeights.get(width) || Math.min(340, fullHeight * 0.4);
    sheet.style.height = Math.max(0, target - covered) + "px";
    if (pendingHeight && covered >= target - 1) {
      clearTimeout(keyboardTimer);
      pendingHeight = 0;
      sheet.hidden = true;
    }
  }
  const attach = tool("Add attachment", "plus", () => {
    const opening = sheet.hidden || Boolean(pendingHeight);
    setAttachments(opening, !opening);
    if (!opening) text.focus({ preventScroll: true });
  });
  attach.classList.add("attachment-toggle");
  attach.setAttribute("aria-controls", sheet.id);
  attach.setAttribute("aria-expanded", "false");
  attach.onpointerdown = event => event.preventDefault();
  text.addEventListener("focus", () => {
    if (!sheet.hidden && !pendingHeight) setAttachments(false, true);
  });
  signal.addEventListener("abort", () => clearTimeout(keyboardTimer), { once: true });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !sheet.hidden && !app.querySelector("dialog[open]")) {
      setAttachments(false);
      attach.focus();
    }
  }, { signal });
  app.replaceChildren(
    el(
      "section",
      "chat",
      header(
        topic.title,
        () => go("/"),
        tool("Settings", "cog", () => go("/topics/" + id + "/settings")),
      ),
      pin,
      el("div", "thread-container", thread, scrollBottom),
      context,
      el("div", "row composer", el("div", "composer-field", text, attach), send),
      sheet,
    ),
  );
  const chatWindow = app.querySelector(".chat");
  resizeComposer();
  window.addEventListener("resize", resizeComposer, { signal });
  if (viewport) {
    const resizeChat = () => {
      const height = thread.clientHeight;
      const atBottom = thread.scrollHeight - thread.scrollTop - height <= 1;
      if (viewport.scale === 1) {
        sizeAttachments();
        chatWindow.style.position = "fixed";
        chatWindow.style.top = `${viewport.offsetTop}px`;
        chatWindow.style.height = `${viewport.height}px`;
        const padding = getComputedStyle(app);
        chatWindow.style.width = `${app.clientWidth - parseFloat(padding.paddingLeft) - parseFloat(padding.paddingRight)}px`;
      } else {
        chatWindow.style.position = "";
        chatWindow.style.top = "";
        chatWindow.style.height = "";
        chatWindow.style.width = "";
      }
      if (atBottom && height !== thread.clientHeight) thread.scrollTop = thread.scrollHeight;
    };
    viewport.addEventListener("resize", resizeChat, { signal });
    viewport.addEventListener("scroll", resizeChat, { signal });
    window.addEventListener("resize", resizeChat, { signal });
    resizeChat();
  }
  // Position once, immediately after mounting. Realtime setup can finish mid-scroll.
  const unread = thread.querySelector(".unread-divider");
  if (unread) unread.scrollIntoView({ block: "center" });
  else thread.scrollTop = thread.scrollHeight;
  let lastRevision;
  function applyTopicUpdate(current) {
    if (signal.aborted) return;
    if (!current) return go("/", true);
    if (!pendingPin) pinned = current.pinnedMessageId;
    Object.assign(topic, current);
    const heading = app.querySelector("h1");
    if (heading) heading.textContent = current.title;
  }
  const stopCache = onDataUpdate((action, body) => {
    if (action === "messages" && body.topicId === id) load().catch(report);
    if (action === "topic" && body.topicId === id) {
      topics.getTopic(id).then(applyTopicUpdate).catch(report);
    }
  });
  signal.addEventListener("abort", stopCache, { once: true });
  topics.getTopic(id).then(applyTopicUpdate).catch(report);
  const stop = await messages.subscribeToMessages(id, async (membership) => {
    if (signal.aborted) return;
    if (membership.status !== "active") return go("/", true);
    try {
      if (lastRevision !== undefined && membership.revision <= lastRevision) return;
      lastRevision = membership.revision;
      const current = await topics.getTopic(id);
      if (signal.aborted) return;
      if (!current) return go("/", true);
      if (current.memberIds.some((key) => !topic.memberIds.includes(key)))
        connections = await connectionService.listConnections();
      if (signal.aborted || membership.revision !== lastRevision) return;
      if (!pendingPin) pinned = current.pinnedMessageId;
      Object.assign(topic, current);
      app.querySelector("h1").textContent = topic.title;
      await load();
    } catch (error) {
      if (!signal.aborted) report(error);
    }
  });
  if (signal.aborted) return stop();
  signal.addEventListener("abort", stop);
  document.addEventListener(
    "visibilitychange",
    () => {
      if (!document.hidden) {
        clearNotification().catch(() => { });
        load().catch(report);
      }
    },
    { signal },
  );
  await load();
}
