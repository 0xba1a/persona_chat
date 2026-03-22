// js/storage/data-store.js
import db from './db.js';

// ─── Store Classes ───

class MessageStore {
  constructor(db) {
    this._table = db.messages;
  }

  async save(message) {
    return this._table.put(message);
  }

  async getById(id) {
    return this._table.get(id);
  }

  async getRecent(count) {
    const msgs = await this._table
      .orderBy('timestamp')
      .reverse()
      .limit(count)
      .toArray();
    return msgs.reverse();
  }

  async getByTimeRange(from, to) {
    return this._table
      .where('timestamp')
      .between(from, to, true, true)
      .sortBy('timestamp');
  }

  async getBySender(senderName) {
    return this._table
      .where('senderName')
      .equals(senderName)
      .sortBy('timestamp');
  }

  async count() {
    return this._table.count();
  }

  async clear() {
    return this._table.clear();
  }
}

class SettingsStore {
  constructor(db) {
    this._table = db.settings;
  }

  async get(key) {
    const entry = await this._table.get(key);
    return entry?.value;
  }

  async set(key, value) {
    return this._table.put({ key, value });
  }

  async delete(key) {
    return this._table.delete(key);
  }

  async getMultiple(keys) {
    const entries = await this._table.bulkGet(keys);
    const result = {};
    for (const entry of entries) {
      if (entry) result[entry.key] = entry.value;
    }
    return result;
  }

  async setMultiple(keyValuePairs) {
    const entries = Object.entries(keyValuePairs).map(([key, value]) => ({ key, value }));
    return this._table.bulkPut(entries);
  }

  async has(key) {
    const count = await this._table.where('key').equals(key).count();
    return count > 0;
  }

  async clear() {
    return this._table.clear();
  }
}

class CharacterFactStore {
  constructor(db) {
    this._table = db.character_facts;
  }

  async save(fact) {
    const existing = await this._table
      .where('[characterId+aboutMember+key]')
      .equals([fact.characterId, fact.aboutMember, fact.key])
      .first();

    if (existing) {
      return this._table.update(existing.id, {
        value: fact.value,
        source: fact.source,
        updatedAt: fact.updatedAt ?? Date.now(),
      });
    }
    return this._table.add({ ...fact, updatedAt: fact.updatedAt ?? Date.now() });
  }

  async getAboutMember(characterId, aboutMember) {
    return this._table
      .where({ characterId, aboutMember })
      .toArray();
  }

  async getAllForCharacter(characterId) {
    return this._table
      .where('characterId')
      .equals(characterId)
      .toArray();
  }

  async countForCharacter(characterId) {
    return this._table
      .where('characterId')
      .equals(characterId)
      .count();
  }

  async pruneOldest(characterId, count) {
    const oldest = await this._table
      .where('characterId')
      .equals(characterId)
      .sortBy('updatedAt');

    const idsToDelete = oldest.slice(0, count).map(f => f.id);
    return this._table.bulkDelete(idsToDelete);
  }

  async clearForCharacter(characterId) {
    return this._table
      .where('characterId')
      .equals(characterId)
      .delete();
  }

  async clear() {
    return this._table.clear();
  }
}

class AffinityStore {
  constructor(db) {
    this._table = db.affinity;
  }

  async get(characterId, aboutMember) {
    return this._table
      .where('[characterId+aboutMember]')
      .equals([characterId, aboutMember])
      .first();
  }

  async getAllForCharacter(characterId) {
    return this._table
      .where('characterId')
      .equals(characterId)
      .toArray();
  }

  async upsert(characterId, aboutMember, updates) {
    const existing = await this.get(characterId, aboutMember);

    if (existing) {
      return this._table.update(existing.id, {
        ...updates,
        updatedAt: Date.now(),
      });
    }
    return this._table.add({
      characterId,
      aboutMember,
      affinity: 0.0,
      interactionCount: 0,
      lastInteraction: Date.now(),
      updatedAt: Date.now(),
      ...updates,
    });
  }

  async clearForCharacter(characterId) {
    return this._table
      .where('characterId')
      .equals(characterId)
      .delete();
  }

  async clear() {
    return this._table.clear();
  }
}

class EmbeddingStore {
  constructor(db) {
    this._table = db.embeddings;
  }

  async save(record) {
    return this._table.put(record);
  }

  async getByMessageId(messageId) {
    return this._table.get(messageId);
  }

  async exists(messageId) {
    const count = await this._table.where('messageId').equals(messageId).count();
    return count > 0;
  }

  async getAll() {
    return this._table.toArray();
  }

  async getByTimeRange(from, to) {
    return this._table
      .where('timestamp')
      .between(from, to, true, true)
      .toArray();
  }

  async count() {
    return this._table.count();
  }

  async clear() {
    return this._table.clear();
  }
}

class CharacterOverrideStore {
  constructor(db) {
    this._table = db.character_overrides;
  }

  async get(characterId) {
    return this._table.get(characterId);
  }

  async save(characterId, overrides) {
    return this._table.put({ characterId, overrides });
  }

  async delete(characterId) {
    return this._table.delete(characterId);
  }

  async getAll() {
    return this._table.toArray();
  }

  async clear() {
    return this._table.clear();
  }
}

// ─── DataStore Facade ───

class DataStore {
  constructor(database) {
    this._db = database;
    this._messages = new MessageStore(this._db);
    this._settings = new SettingsStore(this._db);
    this._characterFacts = new CharacterFactStore(this._db);
    this._affinity = new AffinityStore(this._db);
    this._embeddings = new EmbeddingStore(this._db);
    this._characterOverrides = new CharacterOverrideStore(this._db);
  }

  get messages() { return this._messages; }
  get settings() { return this._settings; }
  get characterFacts() { return this._characterFacts; }
  get affinity() { return this._affinity; }
  get embeddings() { return this._embeddings; }
  get characterOverrides() { return this._characterOverrides; }

  close() {
    this._db.close();
  }

  async deleteAll() {
    this._db.close();
    await this._db.delete();
  }
}

// ─── Singleton Export ───

const dataStore = new DataStore(db);
export default dataStore;
export { DataStore };
