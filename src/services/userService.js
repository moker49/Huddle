import { directoryUserService } from "./directoryUsers.js";
import { localJsonStorage } from "./localJsonStorage.js";
import { createId } from "../utils/createId.js";
const userStorageKeyPrefix = "huddle:local-user";
function isLocalUser(value) {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "displayName" in value &&
    typeof value.displayName === "string"
  );
}
function normalizeLocalUser(value) {
  return {
    id: value.id,
    displayName: normalizeDisplayName(value.displayName),
    tag: typeof value.tag === "string" ? normalizeTag(value.tag) : "",
    phoneNumber:
      typeof value.phoneNumber === "string" ? normalizePhoneNumber(value.phoneNumber) : "",
    avatarUrl: normalizeAvatarUrl(value.avatarUrl),
  };
}
export class LocalUserService {
  storage;
  directoryUsers;
  userPromise = null;
  accountScope = null;
  constructor(storage = localJsonStorage, directoryUsers = directoryUserService) {
    this.storage = storage;
    this.directoryUsers = directoryUsers;
  }
  setAccountScope(accountId) {
    if (this.accountScope === accountId) {
      return;
    }
    this.accountScope = accountId;
    this.userPromise = null;
  }
  async getUser() {
    if (!this.userPromise) {
      this.userPromise = this.loadUser();
    }
    return this.userPromise;
  }
  async updateProfile(profile) {
    const nextDisplayName = normalizeDisplayName(profile.displayName);
    const nextTag = normalizeTag(profile.tag);
    const nextPhoneNumber = normalizePhoneNumber(profile.phoneNumber);
    if (!nextDisplayName) {
      throw new Error("Display name is required.");
    }
    if (!nextTag && !nextPhoneNumber) {
      throw new Error("Tag or phone number is required.");
    }
    const currentUser = await this.getUser();
    const nextUser = {
      ...currentUser,
      displayName: nextDisplayName,
      tag: nextTag,
      phoneNumber: nextPhoneNumber,
    };
    this.userPromise = Promise.resolve(nextUser);
    await this.storage.write(this.getStorageKey(), nextUser);
    await this.directoryUsers.upsertLocalUser(nextUser);
    return nextUser;
  }
  async updateIdentifiers(identifiers) {
    const nextTag = normalizeTag(identifiers.tag);
    const nextPhoneNumber = normalizePhoneNumber(identifiers.phoneNumber);
    if (!nextTag && !nextPhoneNumber) {
      throw new Error("Tag or phone number is required.");
    }
    const currentUser = await this.getUser();
    const nextUser = {
      ...currentUser,
      tag: nextTag,
      phoneNumber: nextPhoneNumber,
    };
    this.userPromise = Promise.resolve(nextUser);
    await this.storage.write(this.getStorageKey(), nextUser);
    await this.directoryUsers.upsertLocalUser(nextUser);
    return nextUser;
  }
  async updateDisplayName(displayName) {
    const currentUser = await this.getUser();
    return this.updateProfile({
      displayName,
      tag: currentUser.tag,
      phoneNumber: currentUser.phoneNumber,
    });
  }
  async updateAvatarUrl(avatarUrl) {
    const currentUser = await this.getUser();
    const nextUser = { ...currentUser, avatarUrl: normalizeAvatarUrl(avatarUrl) };
    this.userPromise = Promise.resolve(nextUser);
    await this.storage.write(this.getStorageKey(), nextUser);
    await this.directoryUsers.upsertLocalUser(nextUser);
    return nextUser;
  }
  async resetLocalData() {
    this.userPromise = null;
    await this.storage.remove(this.getStorageKey());
  }
  async loadUser() {
    const storedUser = await this.storage.read(this.getStorageKey());
    if (isLocalUser(storedUser)) {
      const normalizedUser = normalizeLocalUser(storedUser);
      if (
        normalizedUser.displayName !== storedUser.displayName ||
        normalizedUser.tag !== storedUser.tag ||
        normalizedUser.phoneNumber !== storedUser.phoneNumber ||
        normalizedUser.avatarUrl !== storedUser.avatarUrl
      ) {
        await this.storage.write(this.getStorageKey(), normalizedUser);
      }
      return normalizedUser;
    }
    const user = {
      id: this.accountScope ?? createId(),
      displayName: "",
      tag: "",
      phoneNumber: "",
    };
    await this.storage.write(this.getStorageKey(), user);
    return user;
  }
  getStorageKey() {
    return this.accountScope
      ? `${userStorageKeyPrefix}:${this.accountScope}`
      : userStorageKeyPrefix;
  }
}
function normalizeTag(value) {
  const tag = value.trim().replace(/^tag:/i, "").replace(/[@#]/g, "");
  return tag ? `@${tag}` : "";
}
function normalizeDisplayName(value) {
  return value.replace(/[#@]/g, "").trim();
}
function normalizePhoneNumber(value) {
  const digits = value.replace(/\D/g, "").slice(0, 10);
  return digits ? `#${digits}` : "";
}
function normalizeAvatarUrl(value) {
  return typeof value === "string" && /^https:\/\//i.test(value) ? value : "";
}
export class SupabaseUserService {
  accountScope = null;
  userPromise = null;
  setAccountScope(accountId) {
    if (this.accountScope === accountId) {
      return;
    }
    this.accountScope = accountId;
    this.userPromise = null;
  }
  async getUser() {
    if (!this.accountScope) {
      throw new Error("An authenticated account is required.");
    }
    if (!this.userPromise) {
      this.userPromise = this.loadUser();
    }
    return this.userPromise;
  }
  async updateProfile(profile) {
    const nextDisplayName = normalizeDisplayName(profile.displayName);
    const nextTag = normalizeTag(profile.tag);
    const nextPhoneNumber = normalizePhoneNumber(profile.phoneNumber);
    if (!nextDisplayName) {
      throw new Error("Display name is required.");
    }
    if (!nextTag && !nextPhoneNumber) {
      throw new Error("Tag or phone number is required.");
    }
    return this.saveUser({
      ...(await this.getUser()),
      displayName: nextDisplayName,
      tag: nextTag,
      phoneNumber: nextPhoneNumber,
    });
  }
  async updateIdentifiers(identifiers) {
    const nextTag = normalizeTag(identifiers.tag);
    const nextPhoneNumber = normalizePhoneNumber(identifiers.phoneNumber);
    if (!nextTag && !nextPhoneNumber) {
      throw new Error("Tag or phone number is required.");
    }
    return this.saveUser({
      ...(await this.getUser()),
      tag: nextTag,
      phoneNumber: nextPhoneNumber,
    });
  }
  async updateDisplayName(displayName) {
    const currentUser = await this.getUser();
    return this.updateProfile({
      displayName,
      tag: currentUser.tag,
      phoneNumber: currentUser.phoneNumber,
    });
  }
  async updateAvatarUrl(avatarUrl) {
    return this.saveUser({
      ...(await this.getUser()),
      avatarUrl: normalizeAvatarUrl(avatarUrl),
    });
  }
  async resetLocalData() {
    this.userPromise = null;
  }
  async loadUser() {
    const { supabase } = await import("./supabaseClient.js");
    const { data, error } = await supabase
      .from("profiles")
      .select("id, display_name, tag, phone_number, avatar_url, created_at")
      .eq("id", this.accountScope)
      .maybeSingle();
    if (error) {
      throw error;
    }
    if (data) {
      return mapProfile(data);
    }
    const user = {
      id: this.accountScope,
      displayName: "",
      tag: "",
      phoneNumber: "",
    };
    return this.saveUser(user);
  }
  async saveUser(user) {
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
    this.userPromise = Promise.resolve(user);
    return user;
  }
}
function mapProfile(value) {
  return {
    id: value.id,
    displayName: normalizeDisplayName(value.display_name ?? ""),
    tag: normalizeTag(value.tag ?? ""),
    phoneNumber: normalizePhoneNumber(value.phone_number ?? ""),
    avatarUrl: normalizeAvatarUrl(value.avatar_url ?? ""),
  };
}
export const localUserService = new LocalUserService();
export const userService = new SupabaseUserService();
