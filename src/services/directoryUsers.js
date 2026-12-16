import { localJsonStorage } from "./localJsonStorage.js";
export const defaultUsers = [
  createDefaultUser("erik", 1),
  createDefaultUser("hanna", 2),
  createDefaultUser("kevo", 3),
  createDefaultUser("andre", 4),
  createDefaultUser("karina", 5),
  createDefaultUser("russel", 6),
  createDefaultUser("kleb", 7),
  createDefaultUser("jay", 8),
  createDefaultUser("glenn", 9),
  createDefaultUser("kayla", 10),
];
function createDefaultUser(name, index) {
  return {
    id: name,
    displayName: name,
    tag: `@${name}`,
    phoneNumber: `#${index}`,
    createdAt: new Date(
      `2026-07-11T13:${String(index - 1).padStart(2, "0")}:00.000Z`,
    ).toISOString(),
  };
}
const directoryStorageKey = "huddle:directory-users";
function isDirectoryUsers(value) {
  return (
    Array.isArray(value) &&
    value.every(
      (user) =>
        typeof user === "object" &&
        user !== null &&
        "id" in user &&
        "displayName" in user &&
        "tag" in user &&
        "phoneNumber" in user &&
        "createdAt" in user &&
        typeof user.id === "string" &&
        typeof user.displayName === "string" &&
        typeof user.tag === "string" &&
        typeof user.phoneNumber === "string" &&
        typeof user.createdAt === "string",
    )
  );
}
export class LocalDirectoryUserService {
  storage;
  users = [...defaultUsers];
  usersPromise = null;
  constructor(storage = localJsonStorage) {
    this.storage = storage;
  }
  async listUsers() {
    if (!this.usersPromise) {
      this.usersPromise = this.storage.read(directoryStorageKey).then((storedUsers) => {
        if (isDirectoryUsers(storedUsers)) {
          this.users = mergeDirectoryUsers(defaultUsers, storedUsers);
        }
        return this.users;
      });
    }
    return this.usersPromise;
  }
  async upsertLocalUser(user) {
    const users = await this.listUsers();
    const matchingUser = users.find((currentUser) =>
      usersIdentifySamePerson(currentUser, localUserToDirectoryUser(user)),
    );
    const directoryUser = localUserToDirectoryUser(user, matchingUser?.id);
    this.users = mergeDirectoryUsers(
      users.filter((currentUser) => !usersIdentifySamePerson(currentUser, directoryUser)),
      [directoryUser],
    );
    this.usersPromise = Promise.resolve(this.users);
    await this.storage.write(directoryStorageKey, this.users);
  }
  async resetLocalData() {
    this.users = [...defaultUsers];
    this.usersPromise = Promise.resolve(this.users);
    await this.storage.remove(directoryStorageKey);
  }
}
export class SupabaseDirectoryUserService {
  async listUsers() {
    const { supabase } = await import("./supabaseClient.js");
    const { data, error } = await supabase
      .from("profiles")
      .select("id, display_name, tag, phone_number, avatar_url, created_at")
      .order("created_at", { ascending: true });
    if (error) {
      throw error;
    }
    return (data ?? []).map(mapProfileToDirectoryUser);
  }
  async upsertLocalUser(user) {
    const { supabase } = await import("./supabaseClient.js");
    const { error } = await supabase.from("profiles").upsert({
      id: user.id,
      display_name: user.displayName,
      tag: user.tag,
      phone_number: user.phoneNumber,
      avatar_url: user.avatarUrl ?? "",
    });
    if (error) {
      throw error;
    }
  }
  async resetLocalData() {
    // This service is cloud-backed. Local-data clearing must not delete cloud identity data.
  }
}
export function findDirectoryUser(users, identifier) {
  const rawIdentifier = identifier.trim().toLocaleLowerCase();
  const normalizedIdentifier = normalizeIdentifier(identifier);
  if (!rawIdentifier || !normalizedIdentifier) {
    return null;
  }
  return (
    users.find(
      (user) =>
        user.id.toLocaleLowerCase() === rawIdentifier ||
        user.tag.toLocaleLowerCase() === normalizedIdentifier ||
        user.phoneNumber.toLocaleLowerCase() === normalizedIdentifier,
    ) ?? null
  );
}
export function getDirectoryUserIdForIdentifier(users, identifier) {
  return findDirectoryUser(users, identifier)?.id ?? null;
}
export function getDirectoryConnectionById(users, id) {
  const user = users.find((directoryUser) => directoryUser.id === id);
  return user ? userToConnection(user) : null;
}
export function getDirectoryConnectionForMemberId(users, memberId) {
  return (
    getDirectoryConnectionById(users, memberId) ??
    userToConnectionOrNull(findDirectoryUser(users, memberId))
  );
}
export function normalizeIdentifier(identifier) {
  const trimmedIdentifier = identifier.trim().toLocaleLowerCase();
  if (!trimmedIdentifier) {
    return "";
  }
  if (trimmedIdentifier.startsWith("phone:")) {
    return normalizeIdentifier(trimmedIdentifier.slice("phone:".length));
  }
  if (trimmedIdentifier.startsWith("tag:")) {
    return normalizeIdentifier(trimmedIdentifier.slice("tag:".length));
  }
  if (trimmedIdentifier.startsWith("@") || trimmedIdentifier.startsWith("#")) {
    return trimmedIdentifier;
  }
  return /^\d/.test(trimmedIdentifier) ? `#${trimmedIdentifier}` : `@${trimmedIdentifier}`;
}
export function userToConnection(user) {
  return {
    id: user.id,
    displayName: user.displayName,
    tag: user.tag,
    phoneNumber: user.phoneNumber,
    createdAt: user.createdAt,
    avatarUrl: user.avatarUrl,
  };
}
function mapProfileToDirectoryUser(value) {
  return {
    id: value.id,
    displayName: value.display_name ?? "",
    tag: value.tag ?? "",
    phoneNumber: value.phone_number ?? "",
    createdAt: value.created_at,
    avatarUrl: value.avatar_url ?? undefined,
  };
}
function localUserToDirectoryUser(user, id = user.id) {
  return {
    id,
    displayName: user.displayName,
    tag: user.tag,
    phoneNumber: user.phoneNumber,
    createdAt: new Date("2026-07-15T12:00:00.000Z").toISOString(),
    avatarUrl: user.avatarUrl,
  };
}
function mergeDirectoryUsers(baseUsers, nextUsers) {
  return Array.from(new Map([...baseUsers, ...nextUsers].map((user) => [user.id, user])).values());
}
function userToConnectionOrNull(user) {
  return user ? userToConnection(user) : null;
}
function usersIdentifySamePerson(left, right) {
  return (
    left.id === right.id ||
    Boolean(left.tag && right.tag && left.tag === right.tag) ||
    Boolean(left.phoneNumber && right.phoneNumber && left.phoneNumber === right.phoneNumber)
  );
}
export const localDirectoryUserService = new LocalDirectoryUserService();
export const directoryUserService = new SupabaseDirectoryUserService();
