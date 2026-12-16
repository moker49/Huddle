import { getConnectionDisplayName } from "../models/connectionDisplay.js";
import {
  directoryUserService,
  findDirectoryUser,
  getDirectoryConnectionForMemberId,
  normalizeIdentifier,
  userToConnection,
} from "./directoryUsers.js";
import { getAutoNetworkMemberIdsForPhone } from "./inboundHuddleFixtures.js";
import { localJsonStorage } from "./localJsonStorage.js";
import { getLocalMemberIds, topicIsVisibleToUser } from "./topicVisibility.js";
import { userService } from "./userService.js";
const networkStorageKey = "huddle:network-user-ids";
const topicStorageKey = "huddle:topics:v2";
function isNetworkUserIds(value) {
  return Array.isArray(value) && value.every((userId) => typeof userId === "string");
}
export class LocalConnectionService {
  storage;
  users;
  directoryUsers;
  networkUserIds = [];
  networkUserIdsPromise = null;
  constructor(
    storage = localJsonStorage,
    users = userService,
    directoryUsers = directoryUserService,
  ) {
    this.storage = storage;
    this.users = users;
    this.directoryUsers = directoryUsers;
  }
  setAccountScope(_accountId) {}
  async listConnections() {
    const networkUserIds = await this.loadNetworkUserIds();
    const localUser = await this.users.getUser();
    const directoryUsers = await this.directoryUsers.listUsers();
    const autoNetworkUserIds = getAutoNetworkMemberIdsForPhone(localUser.phoneNumber);
    const localHuddleNetworkUserIds = await this.loadLocalHuddleNetworkUserIds(directoryUsers);
    const networkUserIdSet = new Set([
      ...networkUserIds,
      ...autoNetworkUserIds,
      ...localHuddleNetworkUserIds,
    ]);
    return Array.from(networkUserIdSet)
      .map((networkEntry) => resolveNetworkEntry(networkEntry, directoryUsers))
      .filter((connection) => Boolean(connection))
      .sort((a, b) => getConnectionDisplayName(a).localeCompare(getConnectionDisplayName(b)));
  }
  async addConnection(identifier) {
    const normalizedIdentifier = normalizeIdentifier(identifier);
    const directoryUsers = await this.directoryUsers.listUsers();
    const localUser = await this.users.getUser();
    const user = findDirectoryUser(directoryUsers, normalizedIdentifier);
    if (!normalizedIdentifier) {
      throw new Error("User could not be found.");
    }
    if (
      user?.id === localUser.id ||
      normalizedIdentifier === normalizeIdentifier(localUser.tag) ||
      normalizedIdentifier === normalizeIdentifier(localUser.phoneNumber)
    ) {
      throw new Error("You cannot add yourself to your network.");
    }
    const connection = user ? userToConnection(user) : createPhoneConnection(normalizedIdentifier);
    const networkEntry = user ? user.id : connection.id;
    const networkUserIds = await this.loadNetworkUserIds();
    if (!networkUserIds.includes(networkEntry)) {
      this.networkUserIds = [...networkUserIds, networkEntry];
      await this.saveNetworkUserIds();
    }
    return connection;
  }
  async resetLocalData() {
    this.networkUserIds = [];
    this.networkUserIdsPromise = Promise.resolve(this.networkUserIds);
    await this.storage.remove(networkStorageKey);
  }
  async loadNetworkUserIds() {
    if (!this.networkUserIdsPromise) {
      this.networkUserIdsPromise = this.storage.read(networkStorageKey).then((storedUserIds) => {
        if (isNetworkUserIds(storedUserIds)) {
          this.networkUserIds = storedUserIds;
        }
        return this.networkUserIds;
      });
    }
    return this.networkUserIdsPromise;
  }
  async saveNetworkUserIds() {
    this.networkUserIdsPromise = Promise.resolve(this.networkUserIds);
    await this.storage.write(networkStorageKey, this.networkUserIds);
  }
  async loadLocalHuddleNetworkUserIds(directoryUsers) {
    const localUser = await this.users.getUser();
    const storedTopics = await this.storage.read(topicStorageKey);
    if (!Array.isArray(storedTopics) || !storedTopics.every(isStoredTopic)) {
      return [];
    }
    const localMemberIds = getLocalMemberIds(localUser, directoryUsers);
    return Array.from(
      new Set(
        storedTopics
          .filter((topic) => topicIsVisibleToUser(topic, localUser, directoryUsers))
          .flatMap((topic) => topic.memberIds)
          .filter((memberId) => !localMemberIds.has(memberId)),
      ),
    );
  }
}
export class SupabaseConnectionService {
  directoryUsers;
  accountScope = null;
  constructor(directoryUsers = directoryUserService) {
    this.directoryUsers = directoryUsers;
  }
  setAccountScope(accountId) {
    this.accountScope = accountId;
  }
  async listConnections() {
    const ownerId = this.requireAccountScope();
    const { supabase } = await import("./supabaseClient.js");
    const { error: synchronizationError } = await supabase.rpc("sync_current_user_huddle_network");
    if (synchronizationError) {
      throw synchronizationError;
    }
    const { data, error } = await supabase
      .from("network_members")
      .select("member_id, member_tag, member_phone_number, created_at")
      .eq("owner_id", ownerId)
      .order("created_at", { ascending: true });
    if (error) {
      throw error;
    }
    const users = await this.directoryUsers.listUsers();
    return (data ?? [])
      .map((entry) => resolveCloudConnection(entry, users))
      .filter((connection) => Boolean(connection))
      .sort((a, b) => getConnectionDisplayName(a).localeCompare(getConnectionDisplayName(b)));
  }
  async addConnection(identifier) {
    const ownerId = this.requireAccountScope();
    const { supabase } = await import("./supabaseClient.js");
    const normalizedIdentifier = normalizeIdentifier(identifier);
    if (!normalizedIdentifier) {
      throw new Error("User could not be found.");
    }
    const users = await this.directoryUsers.listUsers();
    const user = findDirectoryUser(users, normalizedIdentifier);
    if (user?.id === ownerId) {
      throw new Error("You cannot add yourself to your network.");
    }
    const memberTag = !user && normalizedIdentifier.startsWith("@") ? normalizedIdentifier : null;
    const memberPhoneNumber =
      !user && normalizedIdentifier.startsWith("#") ? normalizedIdentifier : null;
    const { data: existingEntries, error: existingError } = await supabase
      .from("network_members")
      .select("id")
      .eq("owner_id", ownerId)
      .or(
        user
          ? `member_id.eq.${user.id}`
          : memberTag
            ? `member_tag.eq.${memberTag}`
            : `member_phone_number.eq.${memberPhoneNumber}`,
      );
    if (existingError) {
      throw existingError;
    }
    if (!existingEntries?.length) {
      const { error } = await supabase.from("network_members").insert({
        owner_id: ownerId,
        member_id: user?.id ?? null,
        member_tag: memberTag,
        member_phone_number: memberPhoneNumber,
      });
      if (error) {
        throw error;
      }
    }
    return user ? userToConnection(user) : createPhoneConnection(normalizedIdentifier);
  }
  async resetLocalData() {}
  requireAccountScope() {
    if (!this.accountScope) {
      throw new Error("An authenticated account is required.");
    }
    return this.accountScope;
  }
}
function resolveNetworkEntry(networkEntry, directoryUsers) {
  const userById = getDirectoryConnectionForMemberId(directoryUsers, networkEntry);
  if (userById) {
    return userById;
  }
  if (isPhoneIdentifier(networkEntry)) {
    return createPhoneConnection(networkEntry);
  }
  return null;
}
function isPhoneIdentifier(identifier) {
  return /^#\d+$/.test(identifier) || /^phone:#\d+$/.test(identifier);
}
function createPhoneConnection(identifier) {
  const phoneNumber = identifier.startsWith("phone:")
    ? identifier.slice("phone:".length)
    : identifier;
  if (!/^#\d+$/.test(phoneNumber)) {
    throw new Error("User could not be found.");
  }
  return {
    id: `phone:${phoneNumber}`,
    displayName: "",
    tag: "",
    phoneNumber,
    createdAt: new Date("2026-07-15T12:00:00.000Z").toISOString(),
  };
}
function resolveCloudConnection(entry, users) {
  const user = entry.member_id
    ? getDirectoryConnectionForMemberId(users, entry.member_id)
    : entry.member_tag
      ? getDirectoryConnectionForMemberId(users, entry.member_tag)
      : entry.member_phone_number
        ? getDirectoryConnectionForMemberId(users, entry.member_phone_number)
        : null;
  if (user) {
    return user;
  }
  const identifier = entry.member_tag ?? entry.member_phone_number;
  if (!identifier || entry.member_tag) {
    return null;
  }
  return {
    ...createPhoneConnection(identifier),
    createdAt: entry.created_at,
  };
}
function isStoredTopic(value) {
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
    typeof value.createdAt === "string"
  );
}
export const localConnectionService = new LocalConnectionService();
export const connectionService = new SupabaseConnectionService();
