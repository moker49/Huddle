import { downloadFile, fileSizeLabel, addMedia, bindMediaViewer, chooseMedia, mediaCard, mediaChip, observeMedia, mediaGallery, cachedThumbnail, prepareInstant, prefetchThumbnail as prefetchMedia, rememberSticker } from "./media.js";
import { messageWindow } from "./messageWindow.js";
import { composerPreview, messageLinks, prefetchLinkPreview } from "./linkPreview.js";
import { webLinks } from "../features/messages/webLinks.js";
import { typingIndicator } from "./typing.js";
import { removeClosingSheets } from "./bottomSheet.js";
import { createComposer, composerText } from "./composer.js";
import { onKeyboardImage } from "./native.js";
import { messageService as messages, chatPageSize } from "../services/messageService.js";
import { topicService as topics } from "../services/topicService.js";
import {
  formatMessageDay,
  formatMessageTimestamp,
  getMessageDayKey,
} from "../features/messages/messageDates.js";
import { mediaLibrary } from "./mediaLibrary.js";
import { participationCounts } from "../features/topics/participation.js";
import { createParticipation } from "./participation.js";
import { pollShortcutTarget } from "../features/messages/pollShortcut.js";
import { openingMedia } from "../features/messages/openingMedia.js";
import { groupMessages, groupGalleries } from "../features/messages/messageGrouping.js";
import { getConnectionDisplayName } from "../models/connectionDisplay.js";
import { copyText } from "./clipboard.js";
import { createChatRefresh } from "./chatRefresh.js";
import { refreshUnreadBadge } from "../services/unreadBadge.js";
import { leaveGroup, pickHuddle, topicForm } from "./topics.js";
import { isTopicArchived, getNextTopicArchiveTime } from "../features/topics/topicArchive.js";
import { onDataUpdate, request } from "../services/pocketbase.js";
import { createOptimisticOutbox } from "../services/optimisticOutbox.js";
import { memberOverview } from "./memberOverview.js";
import { createPoll, pollCard, withVote } from "./polls.js";
import { openEmojiPicker } from "./emojiPicker.js";
import { openGifPicker } from "./gifPicker.js";
import { editCanvas, supportsCanvas } from "./canvasEditor.js";
import { composition, compositionKey } from "./canvasScene.js";
import { gifMediaUrl } from "../services/giphy.js";
import { mediaLimitError } from "../features/messages/mediaLimits.js";
import { fadeIn } from "./motion.js";
import { app, avatar, button, confirmDialog, dismissOnBackdrop, editTextDialog, el, header, huddleIcon, icon, personCard, report, showDialog, toast, tool } from "./ui.js";

const outbox = createOptimisticOutbox((input) => messages.createMessage(input));

export function prefetchThumbnail(item,current) {
  if (item.type === "web-preview") return prefetchLinkPreview(item);
  return prefetchMedia(item,current);
}

export function chatThumbnails(topicId) {
  const page = messages.cachedChatMessages(topicId);
  const viewport = window.visualViewport || { height: window.innerHeight, width: window.innerWidth };
  const items = openingMedia(page, viewport.height, viewport.width);
  for (const item of items) prepareInstant(item);
  return items;
}

export async function chat({ user, go, signal, firstPage, contacts, openLinkedHuddle, back, initialScreen = "chat", registerDestination, closeDestination, filters, setNavigationGuard }, topic) {
  const id = topic.id;
  async function clearNotification() {
    if (document.hidden || !("serviceWorker" in navigator)) return;
    const registration = await navigator.serviceWorker.getRegistration("/");
    for (const notification of (await registration?.getNotifications({ tag: `huddle-${id}` })) || []) notification.close();
  }
  const thread = el("div", "thread");
  const participation = createParticipation(topic,{user,signal,go},thread);
  function createView(thread,signal,prefix) {
    const previews = observeMedia(thread);
    const linkRenderer = messageLinks(thread,signal,prefix === "history-" ? row => historyView?.paint(row) : undefined);
    const mediaCards = new Map();
    const gifPreviews = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        gifPreviews.unobserve(target);
        previews.track(target.loadGif());
      }
    }, { root: thread, rootMargin: "400px" });
    window.addEventListener("online", () => {
      for (const card of mediaCards.values()) {
        if (card.retryGif) gifPreviews.observe(card);
      }
    }, { signal });
    signal.addEventListener("abort", () => {
      previews.disconnect();
      gifPreviews.disconnect();
    }, {once:true});
    return {previews,linkRenderer,mediaCards,gifPreviews,signal,prefix,contactUpdates:[],pollStates:new Map()};
  }
  const live = createView(thread,signal,"msg-");
  const { previews, contactUpdates, pollStates, mediaCards } = live;
  let scrollingToBottom = false;
  const scrollBottom = tool("Scroll to bottom", "expand_more", () => {
    scrollingToBottom = true;
    showScrollBottom(false);
    thread.scrollTo({ top: thread.scrollHeight, behavior: "smooth" });
  });
  scrollBottom.classList.add("scroll-bottom-fab");
  scrollBottom.tabIndex = -1;
  function showScrollBottom(show) {
    scrollBottom.classList.toggle("visible", show);
    scrollBottom.tabIndex = show ? 0 : -1;
  }
  let lastScrollTop = 0;
  thread.addEventListener("scroll", () => {
    const current = thread.scrollTop;
    const away = thread.scrollHeight - current - thread.clientHeight > (thread.clientHeight / 3);
    if (!away || current < lastScrollTop) scrollingToBottom = false;
    const show = !scrollingToBottom && current > lastScrollTop && away;
    if (current !== lastScrollTop || !away) showScrollBottom(show);
    lastScrollTop = current;
  }, { passive: true });
  const pendingReactions = new Map();
  const pendingEdits = new Map();
  const pendingPolls = new Map();
  const pendingPins = new Map();
  let pins = [], activeScreen, readThrough, historyView;
  const pinList = el("div","pinned-messages");
  const peopleList = el("div","participation-list");
  const mediaList = el("div","media-panel");
  const draft = await messages.getDraft(id);
  if (signal.aborted) return;
  const attachFiles = files => addMedia(files, id, selected, drawTray, signal);
  const text = createComposer(draft, attachFiles, report);
  const draftPreview = composerPreview(text,signal,user.id,id);
  const context = el("div", "row composer-reply");
  context.hidden = true;
  context.addEventListener("pointerdown", (event) => {
    if (document.activeElement === text) event.preventDefault();
  });
  const titleText = el("span","");
  const titleButton = button(titleText,openMenu,null,"chat-title");
  const menuButton = tool("Huddle menu",huddleIcon("dots-vertical"),openMenu);
  function updateTitle(title) {
    titleText.textContent = title;
    titleButton.ariaLabel = title + " · Huddle menu";
  }
  updateTitle(topic.title);
  const search = tool("Search",huddleIcon("magnify"),() => openWindow(null,true));
  let pollTarget;
  const pollShortcut = tool("Poll",huddleIcon("vote"),() => jump(pollTarget.id));
  pollShortcut.classList.add("poll-shortcut");
  function openMenu() {
    const handle = el("div","sheet-handle");
    handle.tabIndex = -1;
    handle.autofocus = true;
    const sheet = el("dialog","bottom-sheet",handle);
    sheet.ariaLabel = "Huddle menu";
    function row(label,glyph,destination,detail) {
      const action = button(el("span","grow",label),() => {
        sheet.close();
        if (destination === "search") return openWindow();
        return go("/topics/" + id + "/" + destination);
      },glyph,"item sheet-action");
      action.disabled = !destination;
      if (detail) action.append(detail);
      return action;
    }
    const counts = topic.participation && participationCounts(topic.memberIds,topic.participation.answers);
    const summary = counts && el("small","participation-summary",
      counts.pending ? huddleIcon("clock-outline") : String(counts.going));
    if (summary) summary.ariaLabel = counts.pending ? "Responses pending" : counts.going + " going";
    sheet.append(el("div","huddle-group",
      counts && row("Participation",huddleIcon("account-multiple"),"participation",summary),
      row("Media",huddleIcon("image-multiple"),"media"),
      row("Pinned messages","push_pin",pins.length && "pins",el("small","",String(pins.length))),
      row("Search",huddleIcon("magnify"),"search")),
      el("div","huddle-group",row("Huddle settings",huddleIcon("cog-outline"),"settings")),
      leaveGroup(sheet,topic,() => { if (!signal.aborted) return go("/",true); }));
    dismissOnBackdrop(sheet);
    app.append(sheet);
    sheet.showModal();
  }
  let reply,
    actionMessageId,
    initialUnreadId,
    version = 0,
    limit = chatPageSize,
    lastPage = { messages: [], hasOlderMessages: false },
    renderedPage;
  function clearReply() {
    thread.querySelector(".reply-target")?.classList.remove("reply-target");
    reply = undefined;
    context.replaceChildren();
    context.hidden = true;
  }
  const tray = el("div", "attachment-tray");
  const selected = new Map();
  let checking = false;
  function updateComposer(value = composerText(text)) {
    draftPreview.sync(value);
    text.classList.toggle("empty", !value);
    const empty = !value && !selected.size;
    composerAction.classList.toggle("opens-canvas", empty);
    composerAction.title = composerAction.ariaLabel = empty ? "Canvas" : "Send";
    composerAction.disabled = checking || [...selected.values()].some(t => !t.id) ||
      (!empty && !value.trim() && !selected.size);
  }
  function drawTray() {
    tray.replaceChildren();
    for (const t of selected.values()) {
      if (t.tooLarge) {
        selected.delete(t.key);
        t.dispose();
        continue;
      }
      const remove = tool("Remove " + (t.title || t.name), "close", () => {
        selected.delete(t.key || (t.type === "giphy" ? "giphy:" + t.id : t.id));
        t.dispose?.();
        drawTray();
      });
      if (t.key) { tray.append(mediaChip(t, remove)); continue; }
      if (t.type === "giphy") {
        const preview = el("img", "");
        preview.alt = "";
        preview.referrerPolicy = "no-referrer";
        const chip = el("div", "media-chip", icon("gif_box"), preview, remove);
        preview.onerror = () => preview.remove();
        preview.src = t.poster;
        tray.append(chip);
        continue;
      }
      tray.append(el("div", "row attachment-chip", huddleIcon(t.icon || "forum"), el("span", "", t.title), remove));
    }
    updateComposer();
  }
  let connections = [];
  let people = new Map();
  const typing = typingIndicator(topic,user,text,thread,() => people,signal);
  function updateContacts(updated) {
    if (!updated) return;
    connections = updated;
    people = new Map(connections.map(person => [person.id, person]));
    typing.draw();
    for (const refresh of contactUpdates) refresh();
    for (const refresh of historyView?.view.contactUpdates || []) refresh();
    if (pinList.hasChildNodes()) drawPinList();
    if (peopleList.hasChildNodes()) participation.refresh();
  }
  contacts.showWith(updateContacts);

  function names(ids) {
    const labels = ids.slice(0, 3).map((key) => {
      const person = people.get(key);
      return person ? getConnectionDisplayName(person) : "Another member";
    });
    return labels.join(", ") + (ids.length > 3 ? " +" + (ids.length - 3) : "");
  }
  function gifCard(attachment,gifPreviews) {
    const frame = el("button", "giphy-frame");
    frame.type = "button";
    frame.ariaLabel = "Open GIF";
    const card = el("div", "giphy-message", frame);
    if (attachment.ratio > 0) card.style.setProperty("--ratio", attachment.ratio);
    const poster = cachedThumbnail(attachment);
    if (poster) frame.append(poster.cloneNode());
    else card.style.visibility = "hidden";
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (poster && reduced) return card;
    function reveal(content) {
      if (signal.aborted || !card.isConnected) return;
      frame.replaceChildren(content);
      card.style.visibility = "";
      if (!poster && typeof content !== "string") fadeIn(card, "--media-fade-duration");
    }
    card.loadGif = async () => {
      if (signal.aborted || !card.isConnected || card.loadingGif) return;
      card.loadingGif = true;
      card.retryGif = false;
      try {
        const image = el("img", "");
        image.alt = "GIF";
        image.referrerPolicy = "no-referrer";
        await new Promise((resolve, reject) => {
          image.onload = resolve;
          image.onerror = reject;
          image.src = gifMediaUrl(attachment, reduced ? "poster" : "preview");
        });
        frame.onclick = null;
        frame.ariaLabel = "Open GIF";
        reveal(image);
      } catch {
        card.retryGif = true;
        frame.ariaLabel = "Retry GIF";
        frame.onclick = event => { event.preventDefault(); card.loadGif(); };
        if (!poster) reveal("Retry GIF");
      } finally {
        card.loadingGif = false;
      }
    };
    gifPreviews.observe(card);
    return card;
  }

  function linkCard(t,updates = contactUpdates) {
    if (t.backlink) {
      const style = "huddle-link reply-preview backlink";
      const line = t.id ? button("", () => openLinkedHuddle(t.id), null, style) : el("div", style + " unavailable");
      line.append(
        el("span", "reply-arrow", icon("subdirectory_arrow_right")),
        el("span", "", "Linked from"),
        el("span", t.id && !isTopicArchived(t.autoArchiveAt) ? "backlink-icon active" : "backlink-icon",
          t.id ? huddleIcon(t.icon || "forum") : icon("question_mark")),
        el("span", "reply-excerpt", t.title || "Private huddle"),
      );
      if (!t.id) line.append(icon("lock"));
      return line;
    }
    const card = t.id ? button("", () => openLinkedHuddle(t.id), null, "item huddle-link") : el("div", "row item huddle-link unavailable");
    const badge = el("span", !t.id ? "badge private-huddle-icon" : isTopicArchived(t.autoArchiveAt) ? "badge archived-icon" : "badge",
      !t.id ? icon("question_mark") : t.icon ? huddleIcon(t.icon) : t.title[0].toUpperCase());
    const detail = el("small", "", "You don't have access");
    if (t.id) {
      const others = t.memberIds.filter(key => key !== user.id);
      const refresh = () => { detail.textContent = names(others) || "Only you"; };
      refresh();
      updates.push(refresh);
    }
    card.append(badge, el("span", "grow huddle-info",
      el("span", "huddle-title-line", el("strong", "", t.title || "Private huddle")), detail),
      icon(t.id ? "chevron_right" : "lock"));
    return card;
  }
  function fileCard(file, pending) {
    const size = fileSizeLabel(file.size);
    const card = button("", async () => {
      if (await confirmDialog("Download file?", file.name + "\n" + size, "Download")) {
        await downloadFile(file);
      }
    }, null, "item huddle-link");
    card.disabled = pending || file.expired;
    card.title = file.name;
    card.ariaLabel = file.expired ? file.name + " expired" : "Download " + file.name;
    card.append(
      el("span", "badge", huddleIcon("file-document")),
      el("span", "grow huddle-info",
        el("strong", "huddle-title-line", file.name),
        el("small", "", file.expired ? "File expired" : size)),
      icon(file.expired ? "lock" : "download"),
    );
    return card;
  }
  async function confirmLinks(attachments) {
    const { warnings } = await request("link-check", { topicId: id, linkedTopics: attachments.map((t) => t.id) });
    if (signal.aborted) return false;
    const lines = [];
    for (const { title, excluded, reverse } of warnings) {
      if (excluded.length) lines.push(names(excluded) + " cannot open " + title + ".");
      if (reverse.length) lines.push("\n" + names(reverse) + " in " + title + " cannot open " + topic.title + ".");
    }
    return !lines.length || confirmDialog("Member access", lines.join(" "), "Send anyway");
  }
  const uploadingStickers = new Map();
  const mediaKey = t => JSON.stringify([t.id, t.type, t.original, t.preview || "", !!t.expired, t.duration || 0]);
  onKeyboardImage(text, file => {
    if (file.type === "image/gif") return attachFiles([file]);
    const upload = new Map();
    const replyTo = reply;
    addMedia([file], id, upload, () => {
      const item = upload.values().next().value;
      if (!item) return;
      if (!item.id && !item.error) {
        if (uploadingStickers.has(item.key)) return;
        const attachment = {id:item.key, type:"photo", original:file.name};
        const card = el("button", "media-card sticker");
        const image = new Image();
        image.alt = "Sticker";
        image.onload = () => card.style.setProperty("--ratio", image.naturalWidth / image.naturalHeight);
        image.src = item.url;
        card.append(image);
        mediaCards.set(mediaKey(attachment), card);
        historyView?.close(true);
        uploadingStickers.set(item.key, {
          id:item.key, kind:"user", status:"sending", body:"", createdAt:new Date().toISOString(),
          authorId:user.id, authorName:user.displayName, replyToMessageId:replyTo, attachments:[attachment],
        });
        clearReply();
        renderPage(lastPage);
        thread.scrollTop = thread.scrollHeight;
        return;
      }
      upload.clear();
      const pending = uploadingStickers.get(item.key);
      uploadingStickers.delete(item.key);
      if (item.error) {
        item.dispose();
        renderPage(lastPage);
        if (!item.tooLarge) report(Error("Sticker was not sent. Choose it again to retry."));
        return;
      }
      rememberSticker(item.id);
      const card = mediaCards.get(mediaKey(pending.attachments[0]));
      if (card) mediaCards.set(mediaKey(item), card);
      enqueue("", [item], replyTo);
    }, signal);
  });
  const composerAction = el("button", "tool primary composer-action", icon("draw"), icon("send"));
  composerAction.type = "button";
  updateComposer();
  composerAction.onclick = async () => {
    if (composerAction.disabled) return;
    if (composerAction.classList.contains("opens-canvas")) {
      setAttachments(false);
      report();
      composerAction.disabled = true;
      try {
        await editCanvas({ topicId: id, replyToMessageId: reply }, user, signal, refreshCanvas, setNavigationGuard);
      } catch (error) { report(error); }
      finally { updateComposer(); }
      return;
    }
    const attachments = [...selected.values()];
    const links = attachments.filter(t => t.type === "huddle");
    if (links.length) {
      checking = true;
      updateComposer();
      try {
        if (!(await confirmLinks(links)) || signal.aborted ||
          attachments.length !== selected.size || attachments.some((t) => selected.get(t.key || (t.type === "giphy" ? "giphy:" + t.id : t.id)) !== t)) return;
      } catch (error) { report(error); return; }
      finally { checking = false; updateComposer(); }
    }
    report();
    const body = composerText(text);
    const linkPreview = draftPreview.send();
    const replyToMessageId = reply;
    typing.stop();
    text.replaceChildren();
    messages.clearDraft(id).catch(report);
    clearReply();
    selected.clear();
    drawTray();
    enqueue(body, attachments, replyToMessageId, linkPreview);
  };
  function enqueue(body, attachments, replyToMessageId, linkPreview = false, poll) {
    historyView?.close(true);
    const ready = attachments.map(t => {
      if (t.type === "giphy") return t;
      if (!t.key) return t;
      t.dispose();
      if (t.type === "file") return { type: t.type, id: t.id, name: t.name, size: t.size, original: t.original };
      return { type: t.type, id: t.id, original: t.original, preview: t.preview, detail:t.detail, instant:t.instant, width: t.width, height: t.height, duration: t.duration };
    });
    outbox.enqueue(user.id, { topicId: id, attachments: ready, body: body.trim(), linkPreview, poll, simulateFailure: !poll && body === "$#@", authorId: user.id, authorName: user.displayName, authorAvatarUrl: user.avatarUrl, replyToMessageId });
    thread.scrollTop = thread.scrollHeight;
  }
  // Keep the focused composer active during a touch or mouse press.
  composerAction.addEventListener("pointerdown", (event) => {
    if (document.activeElement === text) event.preventDefault();
  });
  text.oninput = () => {
    const value = composerText(text);
    updateComposer(value);
    typing.input(value);
    messages.saveDraft(id, value).catch(report);
  };

  function isStandaloneCanvas(m) {
    return (m.canvas?.length || m.hasCanvas) && !m.body && !m.attachments?.length;
  }

  function messageLabel(m) {
    if (isStandaloneCanvas(m)) return "Canvas";
    if (m.expiredAsset && !m.body && !m.attachments?.length) return m.expiredAsset + " expired";
    if (!m.body && m.attachments?.length > 1 && m.attachments.every(t => t.type !== "huddle" && t.type !== "file"))
      return "Gallery (" + m.attachments.length + ")";
    return m.body || m.attachments?.map((t) => t.type === "video" ? "Video" : t.type === "photo" ? "Photo" : t.type === "giphy" ? "GIF" : t.type === "file" ? t.name : t.title || "Private huddle").join(", ") || "Huddle link";
  }

  function showOriginal(m) {
    const content = el("div","stack",m.body && el("p","",m.body));
    if (m.attachments.length) {
      const gallery = mediaGallery(m.attachments);
      gallery.append(mediaCard(m.attachments[0],{observe:card => card.loadPreview()}));
      content.append(gallery);
      bindMediaViewer(content,m.attachments,signal);
    }
    showDialog("Original message",content);
  }
  function refreshCanvas(sent) {
    if (sent) {
      historyView?.close(true);
      if (sent.replyToMessageId) clearReply();
      if (!lastPage.messages.some(m => m.id === sent.id)) {
        lastPage = {...lastPage, messages:[...lastPage.messages, sent]};
        renderPage(lastPage);
      }
      thread.scrollTop = thread.scrollHeight;
    }
    return load().catch(report);
  }
  // Keep shortcuts stable under the pointer even if preferences arrive mid-press.
  let favorites = [];
  function refreshFavorites() {
    messages.reactionFavorites().then(updated => { favorites = updated; }).catch(() => {});
  }
  refreshFavorites();
  function actions(m) {
    if (signal.aborted) return;
    actionMessageId = m.id;
    messageNode(m.id)?.classList.add("message-actions-open");
    const dialog = el("dialog", "bottom-sheet");
    dialog.setAttribute("aria-label", "Message actions");
    const reactions = el("div", "reaction-shortcuts");
    const common = el("div", "huddle-group");
    const own = el("div", "huddle-group");
    dialog.append(el("div", "sheet-handle"), reactions, common);
    if (m.authorId === user.id) dialog.append(own);
    dialog.onclose = () => {
      if (actionMessageId === m.id) {
        actionMessageId = undefined;
        messageNode(m.id)?.classList.remove("message-actions-open");
      }
    };
    dismissOnBackdrop(dialog);
    function react(emoji) { toggleReaction(m, emoji); }
    function drawShortcuts() {
      const defaults = ["❤️", "😂", "😭", "🔥", "👀", "💀"];
      for (const emoji of [...new Set([...favorites, ...defaults])].slice(0, 6)) {
        const option = button(emoji, () => { dialog.close(); react(emoji); }, null, "reaction-shortcut");
        option.setAttribute("aria-label", "React " + emoji);
        reactions.append(option);
      }
      const more = tool("Choose another reaction", "add_reaction", () => {
        dialog.close();
        return openEmojiPicker(react, signal);
      });
      more.classList.add("reaction-more");
      reactions.append(more);
    }
    drawShortcuts();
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
      historyView?.close(true);
      clearReply();
      reply = m.id;
      document.getElementById("msg-" + reply)?.closest(".message-entry")?.classList.add("reply-target");
      const preview = button("", () => jump(m.id), null, "reply-preview grow");
      preview.append(el("span", "reply-arrow", icon("subdirectory_arrow_right")), el("strong", "", m.authorName), el("span", "reply-excerpt", messageLabel(m)));
      context.replaceChildren(preview, tool("Cancel reply", "close", clearReply));
      context.hidden = false;
      text.focus();
    });
    if (!m.poll && supportsCanvas(m)) {
      if (m.editing?.until > Date.now()) {
        const locked = button(m.editing.name + " is editing…", () => {}, "draw","item sheet-action");
        locked.disabled = true;
        common.append(locked);
      } else action("Remix","draw", () =>
        editCanvas(m,user,signal,refreshCanvas,setNavigationGuard));
    }
    if (m.body) action("Copy", "content_copy", async () => {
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
    if (!m.poll) {
      const isPinned = pins.some(item => item.id === m.id);
      action(isPinned ? "Unpin" : "Pin","push_pin",async () => {
        if (pendingPins.has(m.id)) return;
        pendingPins.set(m.id,!isPinned);
        renderPage(lastPage);
        try {
          const result = await topics.setPinnedMessage(id,m.id,!isPinned);
          topic.pinnedMessages = result.pinnedMessages;
        } catch (error) { report(error); }
        finally {
          pendingPins.delete(m.id);
          if (!signal.aborted) {
            renderPage(lastPage);
            load().catch(report);
          }
        }
      });
    }
    if (m.authorId === user.id) {
      if (m.poll && !m.poll.ended) action("End poll",huddleIcon("vote"),async () => {
        if (await confirmDialog("End poll?","Everyone will see the final results. Voting cannot be reopened.","End poll"))
          await changePoll(m);
      });
      if (m.body && !m.poll) action("Edit", "edit", async () => {
        const body = await editTextDialog("Edit message", m.body);
        if (body == null || body === m.body) return;
        pendingEdits.set(m.id, { body: body.trim(), editedAt: new Date().toISOString() });
        await commitEdit(m.id,() => messages.updateMessage(m.id, body, id));
      });
      action("Delete", "delete", async () => {
        const count = m.attachments?.filter(t => t.type !== "huddle").length || 0;
        const confirmed = count > 1
          ? await confirmDialog(m.attachments.some(t => t.type === "file") ? "Delete message?" : "Delete gallery?", "Delete this message and all " + count + " attachments?", "Delete")
          : await confirmDialog("Delete message?", "Delete this message?", "Delete");
        if (!confirmed) return;
        pendingEdits.set(m.id, { isDeleted: true });
        await commitEdit(m.id,() => messages.deleteMessage(m.id, id));
      });
    }
    app.append(dialog);
    dialog.showModal();
  }

  async function commitEdit(key,save) {
    renderPage(lastPage);
    historyView?.refresh();
    try {
      await save();
      const historical = historyView?.rows().find(m => m.id === key);
      if (historical) Object.assign(historical,pendingEdits.get(key));
    } catch (error) { report(error); }
    finally {
      pendingEdits.delete(key);
      historyView?.refresh();
      if (!signal.aborted) load().catch(report);
    }
  }

  function attachMessageActions(entry, message) {
    const isControl = (event) => event.target.closest("button:not(.bubble, .huddle-link, .media-card, .giphy-frame, .composition)");
    let timer, start, opened = false;
    const cancel = () => { clearTimeout(timer); timer = undefined; };
    entry.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || isControl(event)) return;
      cancel(); opened = false;
      start = { x: event.clientX, y: event.clientY };
      timer = setTimeout(() => {
        timer = undefined;
        if (signal.aborted || !entry.isConnected) return;
        opened = true;
        actions(message);
      }, 500);
    });
    entry.addEventListener("pointermove", (event) => {
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) cancel();
    });
    for (const name of ["pointerup", "pointercancel", "pointerleave"]) entry.addEventListener(name, cancel);
    entry.addEventListener("contextmenu", (event) => {
      if (isControl(event)) return;
      event.preventDefault(); cancel();
      if (!opened || actionMessageId !== message.id) { opened = true; actions(message); }
    });
    entry.addEventListener("click", (event) => {
      if (isControl(event)) return;
      if (event.target.closest("a, .huddle-link, .media-card, .giphy-frame, .composition, .remix-tag")) {
        if (opened) { event.preventDefault(); event.stopImmediatePropagation(); }
      } else if (event.detail === 0 && !opened) actions(message);
      opened = false;
    }, true);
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
    const row = historyView?.rows().find(m => m.id === messageId);
    if (row) row.reactions = state.reactions;
    const entry = messageNode(messageId)?.closest(".message-entry");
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
        refreshFavorites();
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
    const sheet = memberOverview("Reaction overview","No reactions");
    const summary = new Map();
    for (const {emoji,member,mine} of entries) {
      if (!summary.has(emoji)) summary.set(emoji,{label:emoji,members:[],mine:false});
      const group = summary.get(emoji);
      group.members.push(member);
      group.mine ||= mine;
    }
    sheet.updateGroups([...summary.values()]);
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

  function messageNode(key) {
    return document.getElementById((historyView ? "history-" : "msg-") + key);
  }
  function openWindow(target,pinsOnly = false) {
    const searching = !target;
    historyView?.cleanup();
    const lifetime = new AbortController();
    const panel = el("section",searching ? "huddle-screen history-screen" : "history-screen inline-history");
    const scroller = el("div","thread");
    const view = createView(scroller,lifetime.signal,"history-");
    const origin = activeScreen;
    const covered = searching ? screens[origin] : liveThread;
    covered.inert = true;
    if (searching) {
      removeClosingSheets();
      typing.setActive(false);
      chatWindow.append(panel);
      history.pushState({...history.state,messageWindow:true},"",location.href);
    } else liveThread.after(panel);
    const cleanup = () => {
      lifetime.abort();
      panel.remove();
      historyView = undefined;
      covered.inert = false;
      signal.removeEventListener("abort",cleanup);
      if (!signal.aborted) {
        typing.setActive(origin === "chat");
        if (origin === "chat") {
          markRead().catch(report);
          clearNotification().catch(() => {});
        }
      }
    };
    signal.addEventListener("abort",cleanup,{once:true});
    function close(latest = false) {
      if (lifetime.signal.aborted) return;
      cleanup();
      if (latest && origin !== "chat") {
        showScreen("chat");
        if (history.state?.huddleChild) history.go(-2);
        else {
          window.addEventListener("popstate",() => { if (!signal.aborted) closeDestination(); },{once:true});
          history.back();
        }
      } else if (searching) history.back();
      if (latest) thread.scrollTop = thread.scrollHeight;
    }
    const controls = messageWindow({
      panel,thread:scroller,topicId:id,target,pinsOnly,close,
      signal:lifetime.signal,live:() => lastPage,pins:() => pins,
      draw(rows,fragment) {
        const grouped = groupGalleries(optimisticRows(rows).map(m => ({...m,isUnread:false})));
        drawMessages(view,grouped,new Map(grouped.map(m => [m.id,m])),fragment);
      },
    });
    historyView = {...controls,cleanup,close,view,searching};
  }
  let pendingJump, highlighted, highlightTimer;
  function jump(target) {
    if (historyView?.searching) return historyView.jump(target);
    if (activeScreen !== "chat") {
      // Wait for the pins/media route to return to chat before measuring the target.
      pendingJump = target;
      return closeDestination();
    }
    clearTimeout(highlightTimer);
    highlighted?.classList.remove("message-highlight");
    const entry = document.getElementById("msg-"+target)?.closest(".message-entry");
    if (!entry) return historyView ? historyView.jump(target) : openWindow(target);
    historyView?.cleanup();
    centerMessage(entry,"instant");
    highlighted = entry;
    entry.classList.add("message-highlight");
    highlightTimer = setTimeout(() => {
      entry.classList.remove("message-highlight");
      highlighted = undefined;
    },1800);
    lastScrollTop = thread.scrollTop;
    showScrollBottom(thread.scrollHeight-thread.scrollTop-thread.clientHeight > thread.clientHeight/3);
  }

  function centerMessage(node,behavior) {
    const rect = node.getBoundingClientRect();
    const top = thread.scrollTop + rect.top - thread.getBoundingClientRect().top;
    thread.scrollTo({top:top+(rect.height-thread.clientHeight)/2,behavior});
  }
  async function load({ initial = false, older = false, page } = {}) {
    const request = ++version;
    page ??= await messages.listMessagePage(id, { limit, fresh: !initial });
    if (signal.aborted || request !== version) return;
    if (initial && (topic.unreadCount || page.messages.some((message) => message.isUnread))) {
      while (page.hasOlderMessages && page.messages.findIndex(message => message.isUnread) <= 0) {
        limit = Math.max(limit + chatPageSize, (topic.unreadCount || 0) + 1);
        page = await messages.listMessagePage(id, { limit });
        if (signal.aborted || request !== version) return;
      }
      initialUnreadId = page.messages.find((message) => message.isUnread)?.id;
    }
    // Keep the expanded window if the first row was part of a gallery.
    limit = Math.max(limit, page.messages.length);
    // A history read started before a vote may finish after its acknowledgement.
    if (pollStates.size || historyView?.view.pollStates.size) {
      const prior = new Map(lastPage.messages.filter(m => m.poll).map(m => [m.id,m.poll]));
      for (const m of page.messages) {
        const known = prior.get(m.id);
        if (m.poll && known?.revision > m.poll.revision) m.poll = known;
      }
    }
    lastPage = page;
    renderPage(page, older);
    library.sync(page.messages,older);
    if (!initial) await markRead();
  }
  async function markRead() {
    const page = lastPage;
    if (!historyView && activeScreen === "chat" && thread.isConnected && !document.hidden && page.messages.some((message) => message.isUnread)) {
      const latest = page.messages.at(-1).id;
      if (readThrough === latest) return;
      readThrough = latest;
      try {
        await topics.markTopicRead(id,latest);
      } catch (error) {
        if (readThrough === latest) readThrough = undefined;
        throw error;
      }
      topic.unreadCount = 0;
      refreshUnreadBadge();
    }
  }
  let archiveTimer, leaseTimer;
  signal.addEventListener("abort", () => clearTimeout(leaseTimer));
  signal.addEventListener("abort", () => clearTimeout(archiveTimer));
  async function changePoll(message,choices) {
    const key = message.id;
    if (pendingPolls.has(key) || signal.aborted) return;
    pendingPolls.set(key,choices);
    historyView?.refresh();
    renderPage(lastPage);
    try {
      const {poll} = await request(choices ? "vote" : "end-poll",{topicId:id,messageId:key,choices});
      const historical = historyView?.rows().find(m => m.id === key);
      if (historical?.poll) historical.poll = poll;
      const current = lastPage.messages.find(m => m.id === key);
      if (current?.poll && !current.isDeleted && current.poll.revision <= poll.revision) current.poll = poll;
    } catch (error) {
      const state = (historyView?.view.pollStates ?? pollStates).get(key);
      if (choices && state) state.draft = choices;
      if (!signal.aborted) {
        report(error);
        load().catch(report);
      }
    } finally {
      pendingPolls.delete(key);
      historyView?.refresh();
      if (!signal.aborted) renderPage(lastPage);
    }
  }

  let renderedPins, renderedPeople;
  function drawPinList() {
    if (renderedPins && renderedPeople === people && renderedPins.length === pins.length &&
        pins.every((message,i) => message === renderedPins[i])) return;
    renderedPins = pins;
    renderedPeople = people;
    if (!pins.length) {
      pinList.replaceChildren(el("p","center","No pinned messages"));
      return;
    }
    const cards = [...pins].sort((a,b) => (b.createdAt || "").localeCompare(a.createdAt || "")).map(message => {
      const author = message.authorId === user.id ? user : people.get(message.authorId) ||
        {id:message.authorId,displayName:message.authorName || "Pinned message"};
      const excerpt = !message.authorId ? "Go to message" : message.attachment && !message.body && !message.hasCanvas && !message.expiredAsset
        ? message.attachment : messageLabel(message);
      const info = el("span","grow",el("strong","",getConnectionDisplayName(author)),
        el("span","pin-excerpt",excerpt));
      const date = el("small","",formatMessageDay(message.createdAt));
      const card = button("",() => jump(message.id),null,"item");
      card.append(avatar(author),info,date,icon("chevron_right"));
      return card;
    });
    pinList.replaceChildren(el("div","huddle-group",...cards));
  }

  function renderPins(byId) {
    const saved = topic.pinnedMessages ?? (topic.pinnedMessageId ? [{id:topic.pinnedMessageId}] : []);
    pins = saved.filter(item => pendingPins.get(item.id) !== false && !byId.get(item.id)?.isDeleted)
      .map(item => byId.get(item.id) ?? item);
    for (const [key,adding] of pendingPins) {
      const message = byId.get(key);
      if (adding && message && !message.isDeleted && !pins.some(item => item.id === key)) pins.unshift(message);
    }
    if (pinList.hasChildNodes()) drawPinList();
    pollTarget = pollShortcutTarget(topic.activePolls,byId,user.id);
    pollShortcut.hidden = !pollTarget;
    if (pollTarget) {
      pollShortcut.title = pollShortcut.ariaLabel = pollTarget.question + (pollTarget.voted ? " · Voted" : " · Not voted");
      pollShortcut.classList.toggle("unvoted",!pollTarget.voted);
    }
  }
  function optimisticRows(messages) {
    const rows = messages.map(message => ({...message,...pendingEdits.get(message.id)}));
    for (const m of rows) {
      if (!m.poll || m.poll.ended || !pendingPolls.has(m.id)) continue;
      const choices = pendingPolls.get(m.id);
      m.pollBusy = true;
      m.poll = choices ? withVote(m.poll,user,choices) : {...m.poll,ended:true};
    }
    return rows;
  }
  function renderPage(sourcePage, older = false) {
    const page = { ...sourcePage, messages: optimisticRows(outbox.merge(user.id, id, sourcePage.messages)) };
    page.messages.push(...uploadingStickers.values());
    const unreadRoot = page.messages.find(m => m.id === initialUnreadId)?.galleryRoot || initialUnreadId;
    page.messages = groupGalleries(page.messages);
    const byId = new Map(page.messages.map((m) => [m.id, m]));
    for (const [key,state] of pollStates) {
      if (byId.get(key)?.poll && !byId.get(key).isDeleted) continue;
      state.sheet?.close();
      pollStates.delete(key);
    }
    renderPins(byId);
    // Read receipts and subscription startup often return the same visible messages.
    const unreadIndex = unreadRoot ? page.messages.findIndex((message) => message.id === unreadRoot) : -1;
    const displayMessages = page.messages.map((message, index) => ({
      ...message,
      isUnread: unreadIndex < 0 ? message.isUnread : index >= unreadIndex,
      reactions: pendingReactions.get(message.id)?.reactions ?? message.reactions,
    }));
    const snapshot = JSON.stringify([page.hasOlderMessages, displayMessages]);
    if (snapshot === renderedPage) return;
    clearTimeout(leaseTimer);
    const expiry = Math.min(...displayMessages.map(m => m.editing?.until).filter(t => t > Date.now()));
    if (Number.isFinite(expiry)) leaseTimer = setTimeout(() => {
      renderedPage = undefined;
      renderPage(lastPage);
      refreshCanvas();
    }, Math.max(1000, expiry - Date.now() + 100));
    // Measure before moving existing media cards into the new thread.
    const gap = thread.scrollHeight - thread.scrollTop;
    const follow = !older && gap - thread.clientHeight <= 1;
    const top = thread.getBoundingClientRect().top;
    const anchor = !follow && Array.from(thread.querySelectorAll(".bubble")).find(
      (node) => node.getBoundingClientRect().bottom > top,
    );
    const offset = anchor && anchor.getBoundingClientRect().top;
    const contentNodes = document.createDocumentFragment();
    if (page.hasOlderMessages)
      contentNodes.append(
        button(
          "Older messages",
          () => {
            limit += chatPageSize;
            return load({ older: true });
          },
          "expand_less",
        ),
      );
    if (!page.messages.length) contentNodes.append(el("p", "center", "Start the conversation"));
    drawMessages(live,displayMessages,byId,contentNodes);
    // Optimistic sends can render before the initial history request succeeds.
    if (historyStatus.isConnected) contentNodes.prepend(historyStatus);
    thread.replaceChildren(contentNodes);
    renderedPage = snapshot;
    clearTimeout(archiveTimer);
    const nextArchive = getNextTopicArchiveTime(displayMessages.flatMap((m) => m.attachments || []));
    if (nextArchive) archiveTimer = setTimeout(() => {
      renderedPage = undefined;
      renderPage(lastPage);
    }, Math.min(2147483647, nextArchive - Date.now() + 1));
    const replacement = anchor && document.getElementById(anchor.id);
    if (follow) thread.scrollTop = thread.scrollHeight;
    else if (replacement) {
      const delta = replacement.getBoundingClientRect().top - offset;
      if (delta) thread.scrollTop += delta;
    } else if (older) thread.scrollTop = thread.scrollHeight - gap;
  }
  function drawMessages(view,displayMessages,byId,contentNodes) {
    const {signal,previews,mediaCards,gifPreviews,contactUpdates,linkRenderer,prefix,pollStates} = view;
    contactUpdates.length = 0;
    linkRenderer.reset();
    const currentMedia = new Set();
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
      const fallback = own ? user : {
        id: first.authorId,
        displayName: first.authorName,
        tag: "",
        phoneNumber: "",
        avatarUrl: first.authorAvatarUrl,
      };
      const authorProfile = () => people.get(first.authorId) ?? fallback;
      const openPerson = () => personCard(authorProfile(), go);
      const portrait = button("", openPerson, null, "message-avatar");
      portrait.setAttribute("aria-label", first.authorName);
      const refreshPortrait = () => portrait.replaceChildren(avatar(authorProfile()));
      refreshPortrait();
      if (!own) contactUpdates.push(refreshPortrait);
      const author = button(first.authorName, openPerson, null, "author");
      const heading = el("div", "row message-heading", author, el("small", "message-timestamp", formatMessageTimestamp(first.createdAt)));
      let lastGif;
      for (const m of group.messages) {
        const entry = el("div", "message-entry");
        if (m.id === reply) entry.classList.add("reply-target");
        if (m === first) entry.append(portrait, heading);
        const editing = !m.isDeleted && m.editing?.until > Date.now();
        const inlineEditor = editing && !m.canvas && !m.attachments?.length;
        let tag;
        if (editing) {
          const label = m.editing.name || "Someone";
          const description = label + " is editing this remix.";
          tag = button("", () => showDialog("Remix", el("p", "", description)), "draw", "remix-tag editing");
          tag.ariaLabel = description;
          tag.append(el("span", "remix-label", label));
        } else if (m.canvas && !m.isDeleted) {
          if (isStandaloneCanvas(m)) {
            tag = el("span", "remix-tag", icon("layers"), "Canvas");
          } else {
            tag = button("Remixed", () => showOriginal(m), "layers", "remix-tag");
            tag.ariaLabel = "Remixed · View original";
          }
        }
        const urls = !inlineEditor && !m.isDeleted && !m.canvas && !m.poll ? [...webLinks(m.body)] : [];
        const bubble = inlineEditor ? el("div", "bubble editing-line") :
          urls.length || m.poll ? el("div","bubble") : button("", () => { }, null, "bubble");
        if ((urls.length || m.poll) && !m.status) {
          bubble.tabIndex = 0;
          bubble.setAttribute("role","group");
          bubble.onkeydown = event => {
            if (event.target === bubble && (event.key === "Enter" || event.key === " ")) {
              event.preventDefault();
              actions(m);
            }
          };
        }
        bubble.id = prefix + m.id;
        if (m.id === actionMessageId) bubble.classList.add("message-actions-open");
        bubble.disabled = m.isDeleted || m.status === "sending" || m.status === "failed";
        if (!bubble.disabled) attachMessageActions(entry, m);
        if (m.replyToMessageId && !m.isDeleted) {
          const original = byId.get(m.replyToMessageId) ?? m.replyPreview;
          const preview = button("", () => jump(m.replyToMessageId), null, "reply-preview");
          function updatePreview(source) {
            preview.replaceChildren(el("span", "reply-arrow", icon("subdirectory_arrow_right")),
              source && !source.isDeleted ? el("strong", "", source.authorName) : null,
              el("span", "reply-excerpt", source ? (source.isDeleted ? "Message deleted" : messageLabel(source)) : "Original message unavailable"));
          }
          updatePreview(original);
          if (!original && m.replyPreview === undefined) messages.listMessageSegment(id, m.replyToMessageId, 1).then((items) => {
            if (!signal.aborted && preview.isConnected) updatePreview(items.find((item) => item.id === m.replyToMessageId));
          }).catch(() => { });
          entry.append(preview);
        }
        const decorated = m.canvas && !m.isDeleted;
        if (inlineEditor) {
          const text = el("span", "", m.body);
          text.tabIndex = 0;
          text.setAttribute("role", "button");
          text.onkeydown = event => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              actions(m);
            }
          };
          bubble.append(text, " ", tag);
        } else if (m.poll && !m.isDeleted) {
          if (!pollStates.has(m.id)) pollStates.set(m.id,{shares:[]});
          bubble.append(pollCard(m,pollStates.get(m.id),user,key => people.get(key),choices => changePoll(m,choices)));
        } else if (urls.length) linkRenderer.render(bubble,m,urls);
        else bubble.append(m.isDeleted ? "Message deleted" : decorated ? "" : m.body);
        if (m.expiredAsset && !m.isDeleted)
          bubble.append(el("small","expired-media",m.expiredAsset + " expired"));
        if (m.editedAt && !m.isDeleted) bubble.append(el("small", "", "Edited"));
        entry.append(bubble);
        if (decorated) {
          bubble.classList.add("link-only");
          bubble.ariaLabel = "Message actions";
          const key = compositionKey(m);
          currentMedia.add(key);
          if (!mediaCards.has(key)) mediaCards.set(key,composition(m,signal,previews,key));
          entry.append(mediaCards.get(key));
        } else if (!m.isDeleted && m.attachments?.length) {
          if (!m.body && !m.expiredAsset) {
            bubble.classList.add("link-only");
            bubble.setAttribute("aria-label", "Message actions");
          }
          const media = m.attachments.filter(t => t.type === "photo" || t.type === "video");
          const gallery = mediaGallery(media);
          for (const t of m.attachments) {
            let card;
            if (t.type === "file") {
              entry.append(fileCard(t, m.status === "sending" || m.status === "failed"));
              continue;
            }
            if (t.type === "huddle") card = linkCard(t,contactUpdates);
            else {
              const key = t.type === "giphy"
                ? JSON.stringify([t.id, t.type, m.id, t.url, t.poster, t.ratio])
                : mediaKey(t);
              currentMedia.add(key);
              card = mediaCards.get(key);
              if (!card) {
                card = t.type === "giphy" ? gifCard(t,gifPreviews) : mediaCard(t, previews);
                mediaCards.set(key, card);
              }
            }
            if (t.type === "giphy") {
              lastGif?.querySelector(".giphy-attribution")?.remove();
              lastGif = card;
            }
            if (t.type === "huddle" || t.type === "giphy") entry.append(card);
            else gallery.append(card);
          }
          if (media.length) entry.append(gallery);
          if (!uploadingStickers.has(m.id)) bindMediaViewer(entry, m.attachments, signal);
        }
        if (tag && !inlineEditor) entry.append(tag);
        if (m.status === "failed") {
          if (m.clientRequestId) entry.append(el("div", "row message-send-status", icon("subdirectory_arrow_right"), button("Try again", () => outbox.retry(m.id), null, "message-send-retry")));
          else entry.append(el("div", "row message-send-status", el("small", "", "Older message: retry unavailable"), button("Copy text", async () => {
            if (!(await copyText(m.body))) throw Error("Could not copy message text.");
          }, null, "message-send-retry")));
        }
        if (!m.isDeleted && !m.status) renderReactions(entry, m, pendingReactions.get(m.id)?.reactions || m.reactions || []);
        block.append(entry);
      }
      if (lastGif && !lastGif.querySelector(".giphy-attribution")) {
        lastGif.append(Object.assign(el("img", "giphy-attribution"), {
          src: "/giphy-attribution.png", alt: "Powered By GIPHY",
        }));
      }
      contentNodes.append(block);
    }
    for (const [key, card] of mediaCards) {
      if (!currentMedia.has(key)) {
        previews.unobserve(card);
        gifPreviews.unobserve(card);
        mediaCards.delete(key);
      }
    }
  }
  const stopOutbox = outbox.subscribe(() => { if (!signal.aborted) renderPage(lastPage); });
  signal.addEventListener("abort", stopOutbox, { once: true });

  const historyStatus = el("div", "center", "Loading messages…");
  historyStatus.setAttribute("role", "status");
  thread.append(historyStatus);
  const viewport = window.visualViewport;
  const menu = el("div", "attachment-menu");
  menu.id = "attachment-menu";
  menu.setAttribute("role", "group");
  menu.setAttribute("aria-label", "Attachments");
  for (const [label, glyph] of [["Gallery", "image"], ["GIF", "gif_box"], ["File", "file-document"], ["Huddle", "link"], ["Poll", "poll"]]) {
    const option = el("button", "", label === "File" || label === "Huddle" || label === "Poll" ? huddleIcon(glyph) : icon(glyph), label);
    if (label === "Gallery" || label === "File") option.onclick = () => {
      setAttachments(false);
      chooseMedia(id, selected, drawTray, signal, label === "File");
    };
    if (label === "Poll") option.onclick = () => {
      setAttachments(false);
      createPoll(signal,(question,poll) => {
        const target = reply;
        clearReply();
        enqueue(question,[],target,false,poll);
      });
    };
    if (label === "GIF") option.onclick = () => {
      setAttachments(false);
      openGifPicker(item => {
        const error = mediaLimitError(selected, [{ size: 0 }]);
        if (error) return toast(error);
        selected.set("giphy:" + item.id, { type: "giphy", id: item.id, url: item.preview, originalUrl: item.url, poster: item.poster, ratio: item.ratio });
        drawTray();
      }, signal);
    };
    if (label === "Huddle") option.onclick = () => {
      setAttachments(false);
      pickHuddle(id, connections, signal, (t) => {
        selected.set(t.id, { type: "huddle", id: t.id, title: t.title, icon: t.icon, memberIds: t.memberIds, autoArchiveAt: t.autoArchiveAt });
        drawTray();
      }).catch(report);
    };
    menu.append(option);
  }
  const attach = tool("Add attachment", "add", () => setAttachments(menu.inert));
  attach.classList.add("attachment-toggle");
  attach.setAttribute("aria-controls", menu.id);
  function setAttachments(open) {
    menu.inert = !open;
    attach.setAttribute("aria-expanded", String(open));
    attach.title = attach.ariaLabel = open ? "Close attachments" : "Add attachment";
  }
  setAttachments(false);
  attach.onpointerdown = menu.onpointerdown = event => event.preventDefault();
  document.addEventListener("pointerdown", event => {
    if (!menu.inert && !attach.contains(event.target) && !menu.contains(event.target)) setAttachments(false);
  }, { signal });
  document.addEventListener("keydown", event => {
    if (menu.inert) return;
    if (event.key === "Escape") event.preventDefault();
    if (event.key === "Escape" || event.key === "Tab") setAttachments(false);
  }, { signal });
  text.addEventListener("input", () => setAttachments(false));
  const liveThread = el("div", "thread-container", thread, scrollBottom);
  const conversation = el("section","huddle-screen",
    header(titleButton,back,pollShortcut,menuButton),
    el("div","thread-stack",liveThread),
    participation.prompt, tray, typing.label,
    el("div", "row composer", el("div", "composer-field", context, text, attach, draftPreview.toggle, menu), composerAction));
  const screens = {
    chat: conversation,
    pins: el("section","huddle-screen",header("Pinned messages",closeDestination,search),pinList),
    participation: el("section","huddle-screen",header("Participation",closeDestination,participation.more),peopleList),
    media: el("section","huddle-screen",header("Media",closeDestination),mediaList),
    settings: el("section","huddle-screen huddle-editor"),
  };
  const library = mediaLibrary(mediaList,{topicId:id,signal,jump,fileCard,linkCard});
  const chatWindow = el("section","chat",...Object.values(screens));
  let editor;
  signal.addEventListener("abort",() => editor?.abort(),{once:true});
  function showScreen(key,settingsConnections) {
    historyView?.cleanup();
    if (key === "participation" && !topic.participation) return closeDestination();
    if (key === activeScreen) return;
    if (editor) {
      editor.abort();
      editor = undefined;
      screens.settings.replaceChildren();
    }
    activeScreen = key;
    typing.setActive(key === "chat");
    for (const [name,screen] of Object.entries(screens)) screen.inert = name !== key;
    library.setVisible(key === "media");
    setAttachments(false);
    if (key === "pins") drawPinList();
    if (key === "participation" && !peopleList.hasChildNodes()) participation.mount(peopleList,() => people);
    if (key === "settings") {
      editor = new AbortController();
      topicForm({
        go, filters, connections: settingsConnections, signal: editor.signal, closeEditor: closeDestination,
        setNavigationGuard: guard => setNavigationGuard(guard,editor.signal),
        onSaved: result => { applyTopicUpdate(result); closeDestination(); },
      },{...topic},screens.settings);
    }
    if (key === "chat") {
      if (pendingJump) {
        const target = pendingJump;
        pendingJump = undefined;
        jump(target);
      }
      clearNotification().catch(() => {});
      markRead().catch(report);
    }
  }
  function applyTopicUpdate(current) {
    if (signal.aborted) return;
    if (!current) return go("/", true);
    const pinsChanged = topic.pinnedMessageId !== current.pinnedMessageId ||
      JSON.stringify(topic.pinnedMessages) !== JSON.stringify(current.pinnedMessages) ||
      JSON.stringify(topic.activePolls) !== JSON.stringify(current.activePolls);
    const participationChanged = topic.participation?.id !== current.participation?.id ||
      topic.participation?.revision !== current.participation?.revision ||
      (current.participation && topic.memberIds.join() !== current.memberIds.join());
    Object.assign(topic, current);
    typing.draw();
    if (pinsChanged) renderPage(lastPage);
    updateTitle(current.title);
    if (participationChanged) {
      if (!topic.participation && activeScreen === "participation") closeDestination();
      participation.refresh();
    }
  }
  app.replaceChildren(chatWindow);
  renderPins(new Map());
  registerDestination(showScreen);
  showScreen(initialScreen);
  if (viewport) {
    const resizeChat = () => {
      const height = thread.clientHeight;
      const atBottom = thread.scrollHeight - thread.scrollTop - height <= 1;
      if (viewport.scale === 1) {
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
  // Keep the composer and its attachments mounted across a failed history request.
  async function loadHistory(page) {
    if (signal.aborted) return;
    try {
      if (page?.error) throw page.error;
      await load({ initial: true, page });
    } catch (error) {
      if (signal.aborted) return;
      report(error);
      const retry = button("Retry loading messages", async () => {
        historyStatus.textContent = "Loading messages…";
        if (await loadHistory()) await startUpdates();
      });
      historyStatus.replaceChildren(retry);
      return;
    }
    historyStatus.remove();
    if (!signal.aborted) return true;
  }
  if (await loadHistory(await firstPage)) await startUpdates();

  async function startUpdates() {
    // Position once, before realtime setup can interrupt scrolling.
    const unread = thread.querySelector(".unread-divider");
    if (unread) centerMessage(unread,"instant");
    else thread.scrollTop = thread.scrollHeight;
    previews.initialPreviews().then(library.chatReady);
    let lastRevision;
    const stopCache = onDataUpdate((action, body) => {
      if (action === "topic" && body.topicId === id) {
        topics.getTopic(id).then(applyTopicUpdate).catch(report);
      }
    });
    signal.addEventListener("abort", stopCache, { once: true });
    topics.getTopic(id).then(applyTopicUpdate).catch(report);
    // Refreshes consume the network result directly. Cache notifications for
    // other pages and reply previews must never reload the whole thread.
    const refresh = createChatRefresh(load, signal, report);
    const stop = await messages.subscribeToMessages(undefined, async (membership) => {
      if (signal.aborted) return;
      if (membership.topic !== id) {
        const linksToChange = t => t.type === "huddle" && (!t.id || t.id === membership.topic);
        const linked = lastPage.messages.some(m =>
          m.attachments?.some(linksToChange) || m.replyPreview?.attachments?.some(linksToChange));
        if (linked) refresh();
        return;
      }
      if (membership.status !== "active") return go("/", true);
      try {
        if (lastRevision !== undefined && membership.revision <= lastRevision) return;
        lastRevision = membership.revision;
        refresh();
        const current = await topics.getTopic(id);
        if (signal.aborted || membership.revision !== lastRevision) return;
        if (current?.memberIds.some(key => !topic.memberIds.includes(key)))
          contacts.refresh();
        applyTopicUpdate(current);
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
          if (!historyView && activeScreen === "chat") clearNotification().catch(() => { });
          refresh();
        }
      },
      { signal },
    );
    refresh();
  }
}
