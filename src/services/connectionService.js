import { request } from "./pocketbase.js";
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
import { localUserService as userService } from "./userService.js";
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
export const connectionService = {
  async listConnections() {
    const contacts = await request("contacts");
    return contacts.sort((a, b) =>
      getConnectionDisplayName(a).localeCompare(getConnectionDisplayName(b)),
    );
  },
  addConnection: (identifier) =>
    request("add-contact", { identifier: normalizeIdentifier(identifier) }),
  async resetLocalData() {},
};
