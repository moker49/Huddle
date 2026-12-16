export class LocalJsonStorage {
  constructor(storage) {
    this.storage = storage;
  }

  // Resolve the browser default lazily so shared services can load in Node.
  get backend() {
    return this.storage ?? globalThis.localStorage;
  }

  async read(key) {
    const value = this.backend.getItem(key);
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }

  async write(key, value) {
    this.backend.setItem(key, JSON.stringify(value));
  }

  async remove(key) {
    this.backend.removeItem(key);
  }

  async clearNamespace(namespace) {
    const storage = this.backend;
    for (let index = storage.length - 1; index >= 0; index--) {
      const key = storage.key(index);
      if (key?.startsWith(namespace)) storage.removeItem(key);
    }
  }
}

export const localJsonStorage = new LocalJsonStorage();
