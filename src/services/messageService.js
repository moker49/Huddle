import { peekCachedMessages, request, subscribe } from "./pocketbase.js";
import { localJsonStorage } from "./localJsonStorage.js";
import { createId } from "../utils/createId.js";
const initialMessages = [];
export const messagePageSize = 100;
export const chatPageSize = 50;
const messageStorageKey = "huddle:messages:v2";
const draftStorageKeyPrefix = "huddle:message-drafts:v1";
class MessageDraftStore {
  storage;
  accountScope = null;
  draftsByScope = new Map();
  writeChain = Promise.resolve();
  constructor(storage) {
    this.storage = storage;
  }
  setAccountScope(accountId) {
    this.accountScope = accountId;
  }
  async getDraft(topicId) {
    return (await this.loadDrafts())[topicId] ?? "";
  }
  async saveDraft(topicId, body) {
    const scope = this.getScope();
    const write = this.writeChain.then(async () => {
      const drafts = await this.loadDrafts(scope);
      if (body) {
        drafts[topicId] = body;
      } else {
        delete drafts[topicId];
      }
      await this.storage.write(this.getStorageKey(scope), drafts);
    });
    this.writeChain = write.catch(() => undefined);
    await write;
  }
  async clearDraft(topicId) {
    await this.saveDraft(topicId, "");
  }
  async reset() {
    await this.writeChain;
    await this.storage.remove(this.getStorageKey(this.getScope()));
    this.draftsByScope.clear();
    this.writeChain = Promise.resolve();
  }
  getScope() {
    return this.accountScope ?? "local";
  }
  async loadDrafts(scope = this.getScope()) {
    let drafts = this.draftsByScope.get(scope);
    if (!drafts) {
      drafts = this.storage.read(this.getStorageKey(scope)).then((storedDrafts) => {
        if (!isDraftMap(storedDrafts)) {
          return {};
        }
        return storedDrafts;
      });
      this.draftsByScope.set(scope, drafts);
    }
    return drafts;
  }
  getStorageKey(scope) {
    return `${draftStorageKeyPrefix}:${scope}`;
  }
}
function isDraftMap(value) {
  return (
    typeof value === "object" &&
    value !== null &&
    Object.values(value).every((draft) => typeof draft === "string")
  );
}
function isMessage(value) {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    "topicId" in value &&
    "body" in value &&
    "authorName" in value &&
    "createdAt" in value &&
    typeof value.id === "string" &&
    typeof value.topicId === "string" &&
    typeof value.body === "string" &&
    (!("kind" in value) || value.kind === "user" || value.kind === "system") &&
    (!("activityType" in value) || typeof value.activityType === "string") &&
    typeof value.authorName === "string" &&
    typeof value.createdAt === "string" &&
    (!("editedAt" in value) || typeof value.editedAt === "string") &&
    (!("replyToMessageId" in value) || typeof value.replyToMessageId === "string") &&
    (!("isDeleted" in value) || typeof value.isDeleted === "boolean")
  );
}
export class LocalMessageService {
  storage;
  messages = [...initialMessages];
  messagesPromise = null;
  accountScope = null;
  drafts;
  constructor(storage = localJsonStorage) {
    this.storage = storage;
    this.drafts = new MessageDraftStore(storage);
  }
  setAccountScope(accountId) {
    this.accountScope = accountId;
    this.drafts.setAccountScope(accountId);
  }
  async listMessages(topicId) {
    const messages = await this.loadMessages();
    return messages
      .filter((message) => message.topicId === topicId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  async listMessagePage(topicId, options = {}) {
    const limit = options.limit ?? messagePageSize;
    const messages = await this.listMessages(topicId);
    const beforeIndex = options.before
      ? messages.findIndex((message) => message.id === options.before?.id)
      : messages.length;
    const endIndex = beforeIndex < 0 ? messages.length : beforeIndex;
    const startIndex = Math.max(0, endIndex - limit);
    return {
      messages: messages.slice(startIndex, endIndex),
      hasOlderMessages: startIndex > 0,
    };
  }
  async listMessageSegment(topicId, messageId, limit = messagePageSize, relativeSegment = 0) {
    const messages = await this.listMessages(topicId);
    const messageIndex = messages.findIndex((message) => message.id === messageId);
    if (messageIndex < 0) {
      return [];
    }
    const segmentOffsetFromNewest =
      Math.floor((messages.length - 1 - messageIndex) / limit) + relativeSegment;
    if (segmentOffsetFromNewest < 0) {
      return [];
    }
    const endIndex = messages.length - segmentOffsetFromNewest * limit;
    if (endIndex <= 0) {
      return [];
    }
    const startIndex = Math.max(0, endIndex - limit);
    return messages.slice(startIndex, endIndex);
  }
  async createMessage(input) {
    const body = input.body.trim();
    if (!body) {
      throw new Error("Message is required.");
    }
    if (input.replyToMessageId) {
      const replyTarget = (await this.loadMessages()).find(
        (message) => message.id === input.replyToMessageId,
      );
      if (!replyTarget || replyTarget.topicId !== input.topicId) {
        throw new Error("Reply target could not be found.");
      }
    }
    const message = {
      id: createId(),
      topicId: input.topicId,
      body,
      kind: "user",
      authorId: input.authorId,
      authorName: input.authorName,
      authorAvatarUrl: input.authorAvatarUrl,
      createdAt: new Date().toISOString(),
      replyToMessageId: input.replyToMessageId,
    };
    await this.appendMessage(message);
    return message;
  }
  async createActivity(input) {
    const body = input.body.trim();
    if (!body) {
      throw new Error("Activity message is required.");
    }
    const message = {
      id: createId(),
      topicId: input.topicId,
      body,
      kind: "system",
      activityType: input.activityType,
      authorName: "System",
      createdAt: new Date().toISOString(),
    };
    await this.appendMessage(message);
    return message;
  }
  async updateMessage(messageId, body) {
    const nextBody = body.trim();
    if (!nextBody) {
      throw new Error("Message is required.");
    }
    const message = await this.getOwnedUserMessage(messageId);
    if (message.isDeleted) {
      throw new Error("Deleted messages cannot be edited.");
    }
    const editedAt = new Date().toISOString();
    const nextMessage = {
      ...message,
      body: nextBody,
      editedAt: isDifferentMinute(message.createdAt, editedAt) ? editedAt : message.editedAt,
    };
    await this.replaceMessage(nextMessage);
    return nextMessage;
  }
  async deleteMessage(messageId) {
    const message = await this.getOwnedUserMessage(messageId);
    const nextMessage = {
      ...message,
      body: "[deleted]",
      editedAt: undefined,
      isDeleted: true,
    };
    await this.replaceMessage(nextMessage);
    return nextMessage;
  }
  async getDraft(topicId) {
    return this.drafts.getDraft(topicId);
  }
  async saveDraft(topicId, body) {
    await this.drafts.saveDraft(topicId, body);
  }
  async clearDraft(topicId) {
    await this.drafts.clearDraft(topicId);
  }
  async subscribeToMessages(_topicId, _onChange) {
    return () => undefined;
  }
  async resetLocalData() {
    this.messages = [...initialMessages];
    this.messagesPromise = Promise.resolve(this.messages);
    await this.storage.remove(messageStorageKey);
    await this.drafts.reset();
  }
  async loadMessages() {
    if (!this.messagesPromise) {
      this.messagesPromise = this.storage.read(messageStorageKey).then((storedMessages) => {
        if (Array.isArray(storedMessages) && storedMessages.every(isMessage)) {
          this.messages = storedMessages;
        }
        return this.messages;
      });
    }
    return this.messagesPromise;
  }
  async appendMessage(message) {
    this.messages = [...(await this.loadMessages()), message];
    this.messagesPromise = Promise.resolve(this.messages);
    await this.storage.write(messageStorageKey, this.messages);
  }
  async getOwnedUserMessage(messageId) {
    const message = (await this.loadMessages()).find(
      (currentMessage) => currentMessage.id === messageId,
    );
    if (!message || message.kind !== "user") {
      throw new Error("Message could not be found.");
    }
    if (this.accountScope && message.authorId !== this.accountScope) {
      throw new Error("You can only update your own messages.");
    }
    return message;
  }
  async replaceMessage(nextMessage) {
    this.messages = (await this.loadMessages()).map((message) =>
      message.id === nextMessage.id ? nextMessage : message,
    );
    this.messagesPromise = Promise.resolve(this.messages);
    await this.storage.write(messageStorageKey, this.messages);
  }
}
function messagePageBody(topicId, limit, before) {
  return { topicId, beforeId: before?.id, limit: limit + 1 };
}

class PocketBaseMessageRepositoryClient {
  listMessages(topicId) {
    return request("messages", { topicId });
  }
  listMessagePage(topicId, { before, limit, prefetch, fresh }) {
    return request("messages", messagePageBody(topicId, limit, before), { prefetch, fresh });
  }
  listMessageSegment(topicId, messageId, limit, relativeSegment) {
    return request("messages", { topicId, messageId, limit, relativeSegment });
  }
  createMessage(topicId, body, replyToMessageId, clientRequestId, linkedTopics, mediaIds, gifs, linkPreview, poll) {
    return request("send", { topicId, body, replyToMessageId, clientRequestId, linkedTopics, mediaIds, linkPreview, poll,
      giphyIds: gifs?.map(item => item.id),
      giphyMedia: gifs?.every(item => item.url && item.poster) ? gifs.map(({ url, originalUrl, poster, ratio }) => ({ url, originalUrl, poster, ratio })) : undefined });
  }
  updateMessage(messageId, body, topicId) {
    return request("edit", { topicId, messageId, body });
  }
  deleteMessage(messageId, topicId) {
    return request("delete-message", { topicId, messageId });
  }
}
export class PocketBaseMessageService {
  repository;
  drafts;
  constructor(repository = new PocketBaseMessageRepositoryClient(), storage = localJsonStorage) {
    this.repository = repository;
    this.drafts = new MessageDraftStore(storage);
  }
  setAccountScope(accountId) {
    this.drafts.setAccountScope(accountId);
  }
  async listMessages(topicId) {
    return (await this.repository.listMessages(topicId)).map(mapPocketBaseMessage);
  }
  cachedChatMessages(topicId) {
    const rows = peekCachedMessages(messagePageBody(topicId, chatPageSize));
    return rows ? rows.slice(-chatPageSize).map(mapPocketBaseMessage) : [];
  }
  prefetchChat(topicId) {
    // Leave gallery expansion and read receipts to the open chat.
    return this.repository.listMessagePage(topicId, { limit: chatPageSize, prefetch: true });
  }
  async listMessagePage(topicId, options = {}) {
    const limit = options.limit ?? messagePageSize;
    const rows = await this.repository.listMessagePage(topicId, {
      before: options.before,
      fresh: options.fresh,
      limit,
    });
    const messages = rows.map(mapPocketBaseMessage);
    if (messages.length > limit && messages[1]?.galleryRoot && !options.before) {
      return this.listMessagePage(topicId, { ...options, limit: limit + chatPageSize });
    }
    const hasOlderMessages = messages.length > limit;
    return {
      messages: hasOlderMessages ? messages.slice(1) : messages,
      hasOlderMessages,
    };
  }
  async listMessageSegment(topicId, messageId, limit = messagePageSize, relativeSegment = 0) {
    return (
      await this.repository.listMessageSegment(topicId, messageId, limit, relativeSegment)
    ).map(mapPocketBaseMessage);
  }
  async createMessage(input) {
    const body = input.body.trim();
    if (!body && !input.attachments?.length) {
      throw new Error("Message is required.");
    }
    return mapPocketBaseMessage(
      await this.repository.createMessage(input.topicId, body, input.replyToMessageId, input.clientRequestId,
        input.attachments?.filter(item => item.type === "huddle").map(item => item.id),
        input.attachments?.filter(item => item.type === "photo" || item.type === "video" || item.type === "file").map(item => item.id),
        input.attachments?.filter(item => item.type === "giphy"), input.linkPreview, input.poll),
    );
  }
  async updateMessage(messageId, body, topicId) {
    const nextBody = body.trim();
    if (!nextBody) {
      throw new Error("Message is required.");
    }
    return mapPocketBaseMessage(await this.repository.updateMessage(messageId, nextBody, topicId));
  }
  async deleteMessage(messageId, topicId) {
    return mapPocketBaseMessage(await this.repository.deleteMessage(messageId, topicId));
  }
  async toggleReaction(topicId, messageId, emoji) {
    return mapPocketBaseMessage(await request("toggle-reaction", { topicId, messageId, emoji }));
  }
  async reactionFavorites() { return request("reaction-favorites"); }
  async reactionOverview(topicId, messageId) { return request("reaction-overview", { topicId, messageId }); }
  async createActivity(_input) {
    throw new Error("Huddle activities are created with huddle changes.");
  }
  async getDraft(topicId) {
    return this.drafts.getDraft(topicId);
  }
  async saveDraft(topicId, body) {
    await this.drafts.saveDraft(topicId, body);
  }
  async clearDraft(topicId) {
    await this.drafts.clearDraft(topicId);
  }
  async subscribeToMessages(topicId, onChange) {
    return subscribe(onChange, topicId);
  }
  async resetLocalData() {
    await this.drafts.reset();
  }
}
export function mapPocketBaseMessage(row) {
  return {
    id: row.id,
    topicId: row.huddle_id,
    galleryRoot: row.gallery_root || undefined,
    clientRequestId: row.client_request_id ?? undefined,
    body: row.body,
    linkPreview: typeof row.linkPreview === "string" ? row.linkPreview : false,
    poll: row.poll,
    previewPending: !!row.previewPending,
    attachments: row.attachments || [],
    expiredAsset: row.expiredAsset,
    canvas: row.canvas,
    canvasPreview: row.canvasPreview,
    editing: row.editing,
    kind: row.kind,
    activityType: row.activity_type ?? undefined,
    authorId: row.author_id ?? undefined,
    authorName: row.author_name,
    authorAvatarUrl: row.author_avatar_url ?? undefined,
    createdAt: row.created_at,
    replyToMessageId: row.reply_to_message_id ?? undefined,
    replyPreview: row.reply_preview,
    editedAt: row.edited_at ?? undefined,
    isDeleted: Boolean(row.deleted_at),
    // Some mutation RPCs do not include the derived unread flag. Treat an
    // omitted value as false so their optimistic replacement keeps its group.
    isUnread: row.kind !== "system" && row.is_unread === true,
    reactions: Array.isArray(row.reactions) ? row.reactions : [],
  };
}
function isDifferentMinute(first, second) {
  const firstTime = new Date(first).getTime();
  const secondTime = new Date(second).getTime();
  return Number.isNaN(firstTime) || Number.isNaN(secondTime)
    ? first !== second
    : Math.floor(firstTime / 60_000) !== Math.floor(secondTime / 60_000);
}
export const localMessageService = new LocalMessageService();
export const messageService = new PocketBaseMessageService();
