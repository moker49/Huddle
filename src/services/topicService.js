import { formatPublicIdentifier } from "../models/identifierDisplay.js";
import {
  directoryUserService,
  findDirectoryUser,
  getDirectoryConnectionForMemberId,
  getDirectoryUserIdForIdentifier,
  normalizeIdentifier,
} from "./directoryUsers.js";
import { getVisibleInboundHuddleTopics } from "./inboundHuddleFixtures.js";
import { localJsonStorage } from "./localJsonStorage.js";
import { messageService } from "./messageService.js";
import { topicIsVisibleToUser } from "./topicVisibility.js";
import { userService } from "./userService.js";
import { createId } from "../utils/createId.js";
const initialTopics = [];
const topicStorageKey = "huddle:topics:v2";
const abandonedTopicStorageKey = "huddle:abandoned-topics:v1";
function isTopic(value) {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    "title" in value &&
    "memberIds" in value &&
    "createdAt" in value &&
    typeof value.id === "string" &&
    typeof value.title === "string" &&
    Array.isArray(value.memberIds) &&
    value.memberIds.every((memberId) => typeof memberId === "string") &&
    (!("ownerId" in value) || typeof value.ownerId === "string") &&
    (!("ownerTag" in value) || typeof value.ownerTag === "string") &&
    (!("ownerPhoneNumber" in value) || typeof value.ownerPhoneNumber === "string") &&
    typeof value.createdAt === "string" &&
    (!("icon" in value) || typeof value.icon === "string") &&
    (!("autoArchiveAt" in value) || typeof value.autoArchiveAt === "string") &&
    (!("isPinned" in value) || typeof value.isPinned === "boolean") &&
    (!("pinnedMessageId" in value) || typeof value.pinnedMessageId === "string")
  );
}
export class LocalTopicService {
  storage;
  users;
  directoryUsers;
  messages;
  topics = [...initialTopics];
  topicsPromise = null;
  abandonedTopics = [];
  abandonedTopicsPromise = null;
  constructor(
    storage = localJsonStorage,
    users = userService,
    directoryUsers = directoryUserService,
    messages = messageService,
  ) {
    this.storage = storage;
    this.users = users;
    this.directoryUsers = directoryUsers;
    this.messages = messages;
  }
  setAccountScope(_accountId) {}
  async listTopics() {
    const topics = await this.loadTopics();
    const localUser = await this.users.getUser();
    const directoryUsers = await this.directoryUsers.listUsers();
    const visibleTopics = topics.filter((topic) =>
      topicIsVisibleToUser(topic, localUser, directoryUsers),
    );
    const visibleInboundTopics = getVisibleInboundHuddleTopics(localUser.id, localUser.phoneNumber);
    const topicById = new Map(
      [...visibleTopics, ...visibleInboundTopics].map((topic) => [topic.id, topic]),
    );
    return Array.from(topicById.values()).sort(compareTopics);
  }
  async getTopic(id) {
    const topics = await this.listTopics();
    return topics.find((topic) => topic.id === id) ?? null;
  }
  async listAbandonedTopics() {
    return [...(await this.loadAbandonedTopics())].sort(compareTopics);
  }
  async createTopic(input) {
    const title = input.title.trim();
    const localUser = await this.users.getUser();
    const directoryUsers = await this.directoryUsers.listUsers();
    if (!title) {
      throw new Error("Huddle title is required.");
    }
    if (!input.memberIds || input.memberIds.length === 0) {
      throw new Error("At least one member is required.");
    }
    const topic = {
      id: createId(),
      title,
      icon: normalizeTopicIcon(input.icon),
      memberIds: Array.from(
        new Set([
          getDirectoryUserIdForIdentifier(directoryUsers, localUser.tag) ??
            getDirectoryUserIdForIdentifier(directoryUsers, localUser.phoneNumber) ??
            localUser.id,
          ...input.memberIds,
        ]),
      ),
      ownerId: localUser.id,
      ownerTag: localUser.tag,
      ownerPhoneNumber: localUser.phoneNumber,
      createdAt: new Date().toISOString(),
      autoArchiveAt: input.autoArchiveAt,
    };
    this.topics = [topic, ...(await this.loadTopics())];
    await this.saveTopics();
    await this.messages.createActivity({
      topicId: topic.id,
      body: "Huddle created",
      activityType: "huddle_created",
    });
    return topic;
  }
  async updateTopic(id, input) {
    const title = input.title.trim();
    if (!title) {
      throw new Error("Huddle title is required.");
    }
    if (!input.memberIds || input.memberIds.length === 0) {
      throw new Error("At least one member is required.");
    }
    const topics = await this.loadTopics();
    const directoryUsers = await this.directoryUsers.listUsers();
    const topicIndex = topics.findIndex((topic) => topic.id === id);
    if (topicIndex === -1) {
      throw new Error("Huddle could not be found.");
    }
    const currentTopic = topics[topicIndex];
    const nextMemberIds = Array.from(new Set(input.memberIds));
    const topic = {
      ...currentTopic,
      title,
      icon: normalizeTopicIcon(input.icon),
      memberIds: nextMemberIds,
      autoArchiveAt: input.autoArchiveAt,
    };
    this.topics = topics.map((currentTopic) => (currentTopic.id === id ? topic : currentTopic));
    await this.saveTopics();
    await this.createUpdateActivities(currentTopic, topic, directoryUsers);
    return topic;
  }
  async deleteTopic(id) {
    this.topics = (await this.loadTopics()).filter((topic) => topic.id !== id);
    await this.saveTopics();
  }
  async setTopicPinned(id, isPinned) {
    const topics = await this.loadTopics();
    const topic = topics.find((candidateTopic) => candidateTopic.id === id);
    if (!topic) {
      throw new Error("Huddle could not be found.");
    }
    this.topics = topics.map((candidateTopic) =>
      candidateTopic.id === id ? { ...candidateTopic, isPinned } : candidateTopic,
    );
    await this.saveTopics();
  }
  async setPinnedMessage(topicId, messageId) {
    const topics = await this.loadTopics();
    const topic = topics.find((candidateTopic) => candidateTopic.id === topicId);
    if (!topic) {
      throw new Error("Huddle could not be found.");
    }
    if (topic.pinnedMessageId === messageId) {
      return;
    }
    if (messageId) {
      const message = (await this.messages.listMessages(topicId)).find(
        (candidate) => candidate.id === messageId,
      );
      if (!message) {
        throw new Error("Message could not be found in this huddle.");
      }
    }
    const nextTopic = { ...topic, pinnedMessageId: messageId };
    this.topics = topics.map((candidateTopic) =>
      candidateTopic.id === topicId ? nextTopic : candidateTopic,
    );
    await this.saveTopics();
    await this.messages.createActivity({
      topicId,
      body: messageId ? "Message pinned" : "Message unpinned",
      activityType: messageId ? "message_pinned" : "message_unpinned",
    });
  }
  async leaveTopic(id) {
    const topic = (await this.loadTopics()).find((currentTopic) => currentTopic.id === id);
    if (!topic) {
      throw new Error("Huddle could not be found.");
    }
    const localUser = await this.users.getUser();
    const memberName = localUser.displayName || localUser.tag || localUser.phoneNumber || "Member";
    await this.messages.createActivity({
      topicId: id,
      body: `Member left: ${formatPublicIdentifier(memberName)}`,
      activityType: "member_left",
    });
    this.topics = (await this.loadTopics()).filter((currentTopic) => currentTopic.id !== id);
    this.abandonedTopics = [topic, ...(await this.loadAbandonedTopics())];
    await this.saveTopics();
    await this.saveAbandonedTopics();
  }
  async rejoinTopic(id) {
    const abandonedTopics = await this.loadAbandonedTopics();
    const topic = abandonedTopics.find((currentTopic) => currentTopic.id === id);
    if (!topic) {
      throw new Error("Abandoned huddle could not be found.");
    }
    const localUser = await this.users.getUser();
    const memberName = localUser.displayName || localUser.tag || localUser.phoneNumber || "Member";
    this.abandonedTopics = abandonedTopics.filter((currentTopic) => currentTopic.id !== id);
    this.topics = [
      topic,
      ...(await this.loadTopics()).filter((currentTopic) => currentTopic.id !== id),
    ];
    await this.saveAbandonedTopics();
    await this.saveTopics();
    await this.messages.createActivity({
      topicId: id,
      body: `Member rejoined: ${formatPublicIdentifier(memberName)}`,
      activityType: "member_rejoined",
    });
  }
  async markTopicRead(_id) {}
  async subscribeToTopicChanges(_onChange) {
    return () => undefined;
  }
  async resetLocalData() {
    this.topics = [...initialTopics];
    this.topicsPromise = Promise.resolve(this.topics);
    this.abandonedTopics = [];
    this.abandonedTopicsPromise = Promise.resolve(this.abandonedTopics);
    await this.storage.remove(topicStorageKey);
    await this.storage.remove(abandonedTopicStorageKey);
  }
  async loadTopics() {
    if (!this.topicsPromise) {
      this.topicsPromise = this.storage.read(topicStorageKey).then((storedTopics) => {
        if (Array.isArray(storedTopics) && storedTopics.every(isTopic)) {
          this.topics = storedTopics;
        }
        return this.topics;
      });
    }
    return this.topicsPromise;
  }
  async saveTopics() {
    this.topicsPromise = Promise.resolve(this.topics);
    await this.storage.write(topicStorageKey, this.topics);
  }
  async loadAbandonedTopics() {
    if (!this.abandonedTopicsPromise) {
      this.abandonedTopicsPromise = this.storage
        .read(abandonedTopicStorageKey)
        .then((storedTopics) => {
          if (Array.isArray(storedTopics) && storedTopics.every(isTopic)) {
            this.abandonedTopics = storedTopics;
          }
          return this.abandonedTopics;
        });
    }
    return this.abandonedTopicsPromise;
  }
  async saveAbandonedTopics() {
    this.abandonedTopicsPromise = Promise.resolve(this.abandonedTopics);
    await this.storage.write(abandonedTopicStorageKey, this.abandonedTopics);
  }
  async createUpdateActivities(previousTopic, nextTopic, directoryUsers) {
    if (previousTopic.title !== nextTopic.title) {
      await this.messages.createActivity({
        topicId: nextTopic.id,
        body: `Title updated from "${previousTopic.title}" to "${nextTopic.title}"`,
        activityType: "title_updated",
      });
    }
    if (previousTopic.icon !== nextTopic.icon) {
      await this.messages.createActivity({
        topicId: nextTopic.id,
        body: "Huddle icon updated",
        activityType: "icon_updated",
      });
    }
    if (previousTopic.autoArchiveAt !== nextTopic.autoArchiveAt) {
      await this.messages.createActivity({
        topicId: nextTopic.id,
        body: getAutoArchiveActivityBody(previousTopic.autoArchiveAt, nextTopic.autoArchiveAt),
        activityType: "auto_archive_updated",
      });
    }
    const previousMemberIds = new Set(previousTopic.memberIds);
    const nextMemberIds = new Set(nextTopic.memberIds);
    const addedMemberIds = nextTopic.memberIds.filter(
      (memberId) => !previousMemberIds.has(memberId),
    );
    const removedMemberIds = previousTopic.memberIds.filter(
      (memberId) => !nextMemberIds.has(memberId),
    );
    for (const memberId of addedMemberIds) {
      await this.messages.createActivity({
        topicId: nextTopic.id,
        body: `Member added: ${getMemberDisplayName(memberId, directoryUsers)}`,
        activityType: "member_added",
      });
    }
    for (const memberId of removedMemberIds) {
      await this.messages.createActivity({
        topicId: nextTopic.id,
        body: `Member removed: ${getMemberDisplayName(memberId, directoryUsers)}`,
        activityType: "member_removed",
      });
    }
  }
}
function getAutoArchiveActivityBody(previousValue, nextValue) {
  if (!nextValue) {
    return "Auto-archive removed";
  }
  const nextDate = formatAutoArchiveActivityDate(nextValue);
  if (!previousValue) {
    return `Auto-archive set for ${nextDate}`;
  }
  return `Auto-archive updated from ${formatAutoArchiveActivityDate(previousValue)} to ${nextDate}`;
}
function formatAutoArchiveActivityDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  }).format(date);
}
export class SupabaseTopicService {
  users;
  directoryUsers;
  accountScope = null;
  constructor(users = userService, directoryUsers = directoryUserService) {
    this.users = users;
    this.directoryUsers = directoryUsers;
  }
  setAccountScope(accountId) {
    this.accountScope = accountId;
  }
  async listTopics() {
    this.requireAccountScope();
    const { supabase } = await import("./supabaseClient.js");
    const { data, error } = await supabase.rpc("list_visible_huddles");
    if (error) {
      throw error;
    }
    return (data ?? []).map(mapSupabaseHuddle).sort(compareTopics);
  }
  async listAbandonedTopics() {
    this.requireAccountScope();
    const { supabase } = await import("./supabaseClient.js");
    const { data, error } = await supabase.rpc("list_abandoned_huddles");
    if (error) {
      throw error;
    }
    return (data ?? []).map(mapSupabaseHuddle).sort(compareTopics);
  }
  async getTopic(id) {
    const topics = await this.listTopics();
    return topics.find((topic) => topic.id === id) ?? null;
  }
  async createTopic(input) {
    const title = input.title.trim();
    const ownerId = this.requireAccountScope();
    const localUser = await this.users.getUser();
    const directoryUsers = await this.directoryUsers.listUsers();
    if (!title) {
      throw new Error("Huddle title is required.");
    }
    if (!input.memberIds || input.memberIds.length === 0) {
      throw new Error("At least one member is required.");
    }
    const memberInputs = getCloudMemberInputs(input.memberIds, directoryUsers);
    const { supabase } = await import("./supabaseClient.js");
    const { data, error: huddleError } = await supabase.rpc("create_huddle", {
      p_title: title,
      p_icon: normalizeTopicIcon(input.icon) ?? null,
      p_auto_archive_at: input.autoArchiveAt ?? null,
      p_members: memberInputs,
    });
    const huddle = Array.isArray(data) ? data[0] : null;
    if (huddleError || !huddle) {
      throw huddleError ?? new Error("Huddle could not be created.");
    }
    return {
      id: huddle.id,
      title: huddle.title,
      icon: huddle.icon ?? undefined,
      memberIds: Array.from(new Set([ownerId, ...memberInputs.map(getCloudMemberReference)])),
      ownerId: huddle.owner_id,
      ownerTag: localUser.tag,
      ownerPhoneNumber: localUser.phoneNumber,
      createdAt: huddle.created_at,
      autoArchiveAt: huddle.auto_archive_at ?? undefined,
    };
  }
  async updateTopic(id, input) {
    const title = input.title.trim();
    if (!title) {
      throw new Error("Huddle title is required.");
    }
    if (!input.memberIds || input.memberIds.length === 0) {
      throw new Error("At least one member is required.");
    }
    const currentTopic = await this.getTopic(id);
    if (!currentTopic) {
      throw new Error("Huddle could not be found.");
    }
    const directoryUsers = await this.directoryUsers.listUsers();
    const memberInputs = getCloudMemberInputs(input.memberIds, directoryUsers);
    const { supabase } = await import("./supabaseClient.js");
    const { data, error: huddleError } = await supabase.rpc("update_huddle", {
      p_huddle_id: id,
      p_title: title,
      p_icon: normalizeTopicIcon(input.icon) ?? null,
      p_auto_archive_at: input.autoArchiveAt ?? null,
      p_members: memberInputs,
    });
    const huddle = Array.isArray(data) ? data[0] : null;
    if (huddleError || !huddle) {
      throw huddleError ?? new Error("Huddle could not be saved.");
    }
    return {
      ...currentTopic,
      title: huddle.title,
      icon: huddle.icon ?? undefined,
      memberIds: memberInputs.map(getCloudMemberReference),
      autoArchiveAt: huddle.auto_archive_at ?? undefined,
    };
  }
  async deleteTopic(id) {
    this.requireAccountScope();
    const { supabase } = await import("./supabaseClient.js");
    const { error } = await supabase.from("huddles").delete().eq("id", id);
    if (error) {
      throw error;
    }
  }
  async setTopicPinned(id, isPinned) {
    this.requireAccountScope();
    const { supabase } = await import("./supabaseClient.js");
    const { error } = await supabase.rpc("set_huddle_pin", {
      p_huddle_id: id,
      p_is_pinned: isPinned,
    });
    if (error) {
      throw error;
    }
  }
  async setPinnedMessage(topicId, messageId) {
    this.requireAccountScope();
    const { supabase } = await import("./supabaseClient.js");
    const { error } = await supabase.rpc("set_huddle_pinned_message", {
      p_huddle_id: topicId,
      p_message_id: messageId ?? null,
    });
    if (error) {
      throw error;
    }
  }
  async leaveTopic(id) {
    this.requireAccountScope();
    const { supabase } = await import("./supabaseClient.js");
    const { error } = await supabase.rpc("leave_huddle", { p_huddle_id: id });
    if (error) {
      throw error;
    }
  }
  async rejoinTopic(id) {
    this.requireAccountScope();
    const { supabase } = await import("./supabaseClient.js");
    const { error } = await supabase.rpc("rejoin_huddle", { p_huddle_id: id });
    if (error) {
      throw error;
    }
  }
  async markTopicRead(id) {
    this.requireAccountScope();
    const { supabase } = await import("./supabaseClient.js");
    const { error } = await supabase.rpc("mark_huddle_read", { p_huddle_id: id });
    if (error) {
      throw error;
    }
  }
  async subscribeToTopicChanges(onChange) {
    const { supabase } = await import("./supabaseClient.js");
    const channel = supabase
      .channel("huddle-topic-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "huddles" }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "huddle_pins" }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "huddle_members" }, onChange)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "huddle_messages" },
        onChange,
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }
  async resetLocalData() {}
  requireAccountScope() {
    if (!this.accountScope) {
      throw new Error("An authenticated account is required.");
    }
    return this.accountScope;
  }
}
function getMemberDisplayName(memberId, directoryUsers) {
  const connection = getDirectoryConnectionForMemberId(directoryUsers, memberId);
  return (
    connection?.displayName ||
    formatPublicIdentifier(connection?.tag ?? "") ||
    formatPublicIdentifier(connection?.phoneNumber ?? "") ||
    formatPublicIdentifier(memberId)
  );
}
export const localTopicService = new LocalTopicService();
export const topicService = new SupabaseTopicService();
function mapSupabaseHuddle(row) {
  return {
    id: row.id,
    title: row.title,
    icon: row.icon ?? undefined,
    memberIds: row.member_ids ?? [],
    ownerId: row.owner_id,
    ownerTag: row.owner_tag ?? undefined,
    ownerPhoneNumber: row.owner_phone_number ?? undefined,
    createdAt: row.created_at,
    autoArchiveAt: row.auto_archive_at ?? undefined,
    isPinned: row.is_pinned === true,
    pinnedMessageId: row.pinned_message_id ?? undefined,
    unreadCount: row.unread_count ?? 0,
  };
}
function compareTopics(first, second) {
  return (
    Number(Boolean(second.isPinned)) - Number(Boolean(first.isPinned)) ||
    second.createdAt.localeCompare(first.createdAt)
  );
}
function normalizeTopicIcon(icon) {
  const normalizedIcon = icon?.trim();
  return normalizedIcon || undefined;
}
function getCloudMemberInputs(inputMemberIds, directoryUsers) {
  const inputs = inputMemberIds.map((memberId) => {
    const directoryUser = getDirectoryUserForMemberId(memberId, directoryUsers);
    if (directoryUser) {
      return { member_id: directoryUser.id, member_tag: null, member_phone_number: null };
    }
    const normalizedMemberId = normalizeIdentifier(memberId);
    if (normalizedMemberId.startsWith("#") || /^\d/.test(normalizedMemberId)) {
      const phoneNumber = normalizedMemberId.startsWith("#")
        ? normalizedMemberId
        : `#${normalizedMemberId}`;
      return { member_id: null, member_tag: null, member_phone_number: phoneNumber };
    }
    throw new Error("Every huddle member must be in your network.");
  });
  return deduplicateCloudMembers(inputs);
}
function getDirectoryUserForMemberId(memberId, directoryUsers) {
  return findDirectoryUser(directoryUsers, memberId);
}
function deduplicateCloudMembers(members) {
  const seen = new Set();
  return members.filter((member) => {
    const reference = getCloudMemberReference(member);
    if (seen.has(reference)) {
      return false;
    }
    seen.add(reference);
    return true;
  });
}
function getCloudMemberReference(member) {
  return member.member_id ?? member.member_tag ?? member.member_phone_number ?? "";
}
