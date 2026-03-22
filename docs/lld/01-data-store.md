# Module 1: Data Store — Low-Level Design

> **Module**: Data Store
> **Files**: `js/storage/data-store.js`, `js/storage/db.js`
> **Dependencies**: Dexie.js (CDN)
> **Consumers**: All other modules (UI, Orchestrator, LLM Interface, Chat Personas)
> **HLD Reference**: Section 8 — Data Storage

---

## 1. Module Overview

The Data Store module is the **single persistence layer** for the entire application. It
provides a storage-engine-agnostic interface that all other modules use to read and write
data. The current implementation is backed by **IndexedDB via Dexie.js**, but the interface
is designed so the underlying engine can be swapped (e.g., to a cloud REST API) without
changing any consumer code.

**Key design principle:** No other module directly touches IndexedDB or Dexie. All
persistence goes through this module's exported store interfaces.

---

## 2. Responsibilities & Boundaries

### This Module Does

- Define and manage the database schema (tables, indexes, migrations)
- Provide typed repository classes for each data domain (messages, settings, facts, etc.)
- Abstract away the storage engine behind a clean async interface
- Handle schema versioning and data migrations
- Provide query capabilities (by index, by compound key, range queries)
- Manage the database connection lifecycle (open, close)

### This Module Does NOT Do

- Business logic (no message formatting, no affinity math, no prompt building)
- Encryption/decryption of API keys (that's the LLM Interface module's job)
- Input validation beyond type checking (callers validate their own domain data)
- Caching or memoization (callers manage their own caches if needed)

### Interface Boundary

```
┌─────────────────────────────────────────────────┐
│           Consumer Modules                       │
│  (UI, Orchestrator, LLM Interface, Personas)     │
│                                                  │
│  dataStore.messages.save(msg)                    │  ◄── Consumer calls store methods
│  dataStore.settings.get('theme')                 │      with plain JS objects
│  dataStore.characterFacts.getForCharacter('vex') │
└──────────────────────┬──────────────────────────┘
                       │
            ┌──────────▼──────────┐
            │    Data Store       │  ◄── THIS MODULE
            │    (Store Classes)  │      Translates calls to storage engine ops
            └──────────┬──────────┘
                       │
            ┌──────────▼──────────┐
            │  Storage Engine     │  ◄── Currently: Dexie.js / IndexedDB
            │  (Swappable)        │      Future: Cloud API client
            └─────────────────────┘
```

---

## 3. File Structure

```
js/storage/
├── data-store.js       # DataStore facade — main entry point, exports singleton
└── db.js               # Dexie database instance, schema definition, migrations
```

**Why two files:**
- `db.js` contains the Dexie-specific setup (schema, indexes, versioning). This is the
  file that gets replaced when migrating to a different storage engine.
- `data-store.js` contains the store classes and the `DataStore` facade. These define the
  **public interface** that all consumers depend on. Store method signatures stay the same
  regardless of the underlying engine.

---

## 4. Data Structures

All data flows through this module as **plain JavaScript objects** (POJOs). No classes,
no prototypes — just objects with known shapes. This ensures the interface remains
serialization-friendly (important for future cloud migration).

### 4.1 Message Record

```javascript
/**
 * @typedef {Object} MessageRecord
 * @property {string}  id         - UUID (crypto.randomUUID())
 * @property {number}  timestamp  - Unix timestamp in ms (Date.now())
 * @property {string}  senderName - Display name ("Bala", "Vex", "Sunny")
 * @property {string}  senderId   - Character ID or 'user' (orchestrator-internal)
 * @property {string}  content    - Message text
 * @property {string}  type       - 'text' (future: 'image', 'system')
 * @property {number}  depth      - Chain depth (0 = human-initiated)
 */
```

### 4.2 Settings Entry

```javascript
/**
 * @typedef {Object} SettingsEntry
 * @property {string} key   - Setting name (primary key)
 * @property {*}      value - Any JSON-serializable value
 */
```

**Known settings keys:**

| Key | Type | Description |
|---|---|---|
| `llm_backend` | `string` | `'webllm'` \| `'wllama'` \| `'openai'` \| `'anthropic'` \| `'gemini'` |
| `llm_model` | `string` | Selected model identifier |
| `api_key_encrypted` | `ArrayBuffer` | Encrypted API key ciphertext |
| `api_key_iv` | `ArrayBuffer` | AES-GCM initialization vector |
| `theme` | `string` | `'light'` \| `'dark'` \| `'system'` |
| `setup_complete` | `boolean` | Whether first-run setup is done |
| `human_display_name` | `string` | User's chosen display name |
| `human_age` | `number` | User's age |
| `human_sex` | `string` | `'male'` \| `'female'` \| `'non-binary'` \| `'prefer not to say'` |
| `max_depth` | `number` | Chain reaction depth limit (default: 2) |
| `bot_response_probability` | `number` | Bot-to-bot response weight (default: 0.15) |

### 4.3 Character Fact Record

```javascript
/**
 * @typedef {Object} CharacterFactRecord
 * @property {number} [id]         - Auto-increment ID (assigned by DB)
 * @property {string} characterId  - Owning character ('sunny', 'vex', etc.)
 * @property {string} aboutMember  - Display name of who this fact is about
 * @property {string} key          - Fact identifier ('occupation', 'mood', etc.)
 * @property {string} value        - Fact value
 * @property {string} source       - Message ID where fact was learned
 * @property {number} updatedAt    - Timestamp of last update
 */
```

### 4.4 Affinity Record

```javascript
/**
 * @typedef {Object} AffinityRecord
 * @property {number} [id]              - Auto-increment ID
 * @property {string} characterId       - Which character holds this opinion
 * @property {string} aboutMember       - Display name of the member
 * @property {number} affinity          - Score: -1.0 to +1.0
 * @property {number} interactionCount  - Total interactions counted
 * @property {number} lastInteraction   - Timestamp of last interaction
 * @property {number} updatedAt         - Timestamp of last update
 */
```

### 4.5 Embedding Record

```javascript
/**
 * @typedef {Object} EmbeddingRecord
 * @property {string}      messageId  - Reference to messages table (primary key)
 * @property {ArrayBuffer} vector     - 384-dim Float32Array as ArrayBuffer
 * @property {string}      content    - Cached message text
 * @property {string}      senderName - Who authored the message
 * @property {number}      timestamp  - Message timestamp
 */
```

### 4.6 Character Override Record

```javascript
/**
 * @typedef {Object} CharacterOverrideRecord
 * @property {string} characterId - Which character this overrides (primary key)
 * @property {Object} overrides   - JSON blob of overridden config fields
 */
```

---

## 5. Detailed Component Design

### 5.1 Database Schema (`db.js`)

This file creates and exports the Dexie database instance with the full schema.

```javascript
// js/storage/db.js
import Dexie from 'dexie';

const db = new Dexie('PersonaChatDB');

db.version(1).stores({
  // Table: messages
  // Primary key: id | Indexed: timestamp, senderName, senderId
  messages: 'id, timestamp, senderName, senderId',

  // Table: character_facts
  // Primary key: ++id (auto-increment) | Indexed: characterId, aboutMember
  // Compound unique index: [characterId+aboutMember+key]
  character_facts: '++id, characterId, aboutMember, [characterId+aboutMember+key]',

  // Table: affinity
  // Primary key: ++id | Compound unique index: [characterId+aboutMember]
  affinity: '++id, characterId, [characterId+aboutMember]',

  // Table: embeddings
  // Primary key: messageId | Indexed: senderName, timestamp
  embeddings: 'messageId, senderName, timestamp',

  // Table: settings
  // Primary key: key
  settings: 'key',

  // Table: character_overrides
  // Primary key: characterId
  character_overrides: 'characterId'
});

export default db;
```

**Schema notes:**
- Dexie only indexes explicitly listed columns. Non-indexed columns (`content`, `value`,
  `vector`, etc.) are stored but not queryable via indexes.
- `++id` means auto-incrementing integer primary key.
- `[characterId+aboutMember+key]` is a compound index for unique constraint enforcement.
- Properties not listed in the schema string are still stored — Dexie stores the full object,
  it just only indexes what you declare.

**Migration strategy:**
Future schema changes add new `db.version(N)` calls with `.stores()` and optional
`.upgrade(tx => { ... })` functions. Dexie handles migrations automatically on database open.

```javascript
// Example future migration:
db.version(2).stores({
  // Add a new 'chat_rooms' table
  chat_rooms: '++id, name, createdAt',
  // Existing tables unchanged — Dexie preserves them
}).upgrade(tx => {
  // Optional data migration logic
});
```

---

### 5.2 DataStore Facade (`data-store.js`)

The `DataStore` class is the **single entry point** that all consumer modules import.
It instantiates all store classes and provides access via getters.

```javascript
// js/storage/data-store.js
import db from './db.js';

// ─── Store Classes (defined below) ───

class MessageStore { /* ... */ }
class SettingsStore { /* ... */ }
class CharacterFactStore { /* ... */ }
class AffinityStore { /* ... */ }
class EmbeddingStore { /* ... */ }
class CharacterOverrideStore { /* ... */ }

// ─── DataStore Facade ───

class DataStore {
  constructor() {
    this._db = db;
    this._messages = new MessageStore(this._db);
    this._settings = new SettingsStore(this._db);
    this._characterFacts = new CharacterFactStore(this._db);
    this._affinity = new AffinityStore(this._db);
    this._embeddings = new EmbeddingStore(this._db);
    this._characterOverrides = new CharacterOverrideStore(this._db);
  }

  /** @returns {MessageStore} */
  get messages() { return this._messages; }

  /** @returns {SettingsStore} */
  get settings() { return this._settings; }

  /** @returns {CharacterFactStore} */
  get characterFacts() { return this._characterFacts; }

  /** @returns {AffinityStore} */
  get affinity() { return this._affinity; }

  /** @returns {EmbeddingStore} */
  get embeddings() { return this._embeddings; }

  /** @returns {CharacterOverrideStore} */
  get characterOverrides() { return this._characterOverrides; }

  /**
   * Close the database connection.
   * Call during app teardown or before engine swap.
   */
  close() {
    this._db.close();
  }

  /**
   * Delete the entire database. Used by "Clear all data" in settings.
   * @returns {Promise<void>}
   */
  async deleteAll() {
    this._db.close();
    await Dexie.delete('PersonaChatDB');
  }
}

// ─── Singleton Export ───

const dataStore = new DataStore();
export default dataStore;
```

**Why a singleton?** There should be exactly one database connection per page lifecycle.
All modules import the same `dataStore` instance. This also simplifies future engine
swapping — change the singleton creation logic, everything else follows.

---

### 5.3 MessageStore

```javascript
class MessageStore {
  constructor(db) {
    this._table = db.messages;
  }

  /**
   * Save a new message.
   * @param {MessageRecord} message - Must include id, timestamp, senderName, senderId, content, type, depth
   * @returns {Promise<string>} The message id
   */
  async save(message) {
    return this._table.put(message);
  }

  /**
   * Get a single message by ID.
   * @param {string} id
   * @returns {Promise<MessageRecord|undefined>}
   */
  async getById(id) {
    return this._table.get(id);
  }

  /**
   * Get the most recent N messages, ordered by timestamp ascending.
   * Used by Orchestrator to build recentHistory for dispatch payloads.
   * @param {number} count - Number of messages to retrieve
   * @returns {Promise<MessageRecord[]>}
   */
  async getRecent(count) {
    return this._table
      .orderBy('timestamp')
      .reverse()
      .limit(count)
      .toArray()
      .then(msgs => msgs.reverse()); // Return in chronological order
  }

  /**
   * Get all messages in a timestamp range.
   * @param {number} from - Start timestamp (inclusive)
   * @param {number} to   - End timestamp (inclusive)
   * @returns {Promise<MessageRecord[]>}
   */
  async getByTimeRange(from, to) {
    return this._table
      .where('timestamp')
      .between(from, to, true, true)
      .sortBy('timestamp');
  }

  /**
   * Get all messages by a specific sender.
   * @param {string} senderName
   * @returns {Promise<MessageRecord[]>}
   */
  async getBySender(senderName) {
    return this._table
      .where('senderName')
      .equals(senderName)
      .sortBy('timestamp');
  }

  /**
   * Get total message count. Used by UI for storage stats.
   * @returns {Promise<number>}
   */
  async count() {
    return this._table.count();
  }

  /**
   * Delete all messages. Used by "Clear all data".
   * @returns {Promise<void>}
   */
  async clear() {
    return this._table.clear();
  }
}
```

**Caller example (Orchestrator dispatching):**
```javascript
// In orchestrator/dispatcher.js — saving a new message:
import dataStore from '../storage/data-store.js';

const messageRecord = {
  id: crypto.randomUUID(),
  timestamp: Date.now(),
  senderName: 'Bala',
  senderId: 'user',
  content: 'I had a bad day',
  type: 'text',
  depth: 0
};
await dataStore.messages.save(messageRecord);

// Building recent history for dispatch payload:
const recentHistory = await dataStore.messages.getRecent(15);
```

---

### 5.4 SettingsStore

```javascript
class SettingsStore {
  constructor(db) {
    this._table = db.settings;
  }

  /**
   * Get a setting value by key.
   * @param {string} key
   * @returns {Promise<*>} The setting value, or undefined if not set
   */
  async get(key) {
    const entry = await this._table.get(key);
    return entry?.value;
  }

  /**
   * Set a setting value. Creates or overwrites.
   * @param {string} key
   * @param {*} value - Must be JSON-serializable (or ArrayBuffer for encrypted keys)
   * @returns {Promise<string>} The key
   */
  async set(key, value) {
    return this._table.put({ key, value });
  }

  /**
   * Delete a setting.
   * @param {string} key
   * @returns {Promise<void>}
   */
  async delete(key) {
    return this._table.delete(key);
  }

  /**
   * Get multiple settings at once.
   * @param {string[]} keys
   * @returns {Promise<Object>} Map of key → value (missing keys are omitted)
   */
  async getMultiple(keys) {
    const entries = await this._table.bulkGet(keys);
    const result = {};
    for (const entry of entries) {
      if (entry) result[entry.key] = entry.value;
    }
    return result;
  }

  /**
   * Set multiple settings atomically.
   * @param {Object} keyValuePairs - { key1: value1, key2: value2, ... }
   * @returns {Promise<void>}
   */
  async setMultiple(keyValuePairs) {
    const entries = Object.entries(keyValuePairs).map(([key, value]) => ({ key, value }));
    return this._table.bulkPut(entries);
  }

  /**
   * Check if a setting exists.
   * @param {string} key
   * @returns {Promise<boolean>}
   */
  async has(key) {
    const count = await this._table.where('key').equals(key).count();
    return count > 0;
  }

  /**
   * Delete all settings. Used by "Clear all data".
   * @returns {Promise<void>}
   */
  async clear() {
    return this._table.clear();
  }
}
```

**Caller example (Setup screen saving user profile):**
```javascript
// In ui/setup.js — saving first-run settings:
import dataStore from '../storage/data-store.js';

await dataStore.settings.setMultiple({
  human_display_name: 'Bala',
  human_age: 28,
  human_sex: 'male',
  llm_backend: 'openai',
  llm_model: 'gpt-4o-mini',
  setup_complete: true
});
```

**Caller example (LLM Interface reading backend config):**
```javascript
// In llm/api.js — reading API settings:
import dataStore from '../storage/data-store.js';

const { llm_backend, llm_model, api_key_encrypted, api_key_iv } =
  await dataStore.settings.getMultiple([
    'llm_backend', 'llm_model', 'api_key_encrypted', 'api_key_iv'
  ]);
```

---

### 5.5 CharacterFactStore

```javascript
class CharacterFactStore {
  constructor(db) {
    this._table = db.character_facts;
  }

  /**
   * Store or update a fact. Uses compound index for upsert behavior:
   * same (characterId, aboutMember, key) → overwrites the value.
   * @param {CharacterFactRecord} fact
   * @returns {Promise<number>} The auto-increment id
   */
  async save(fact) {
    // Check if a fact with this compound key already exists
    const existing = await this._table
      .where('[characterId+aboutMember+key]')
      .equals([fact.characterId, fact.aboutMember, fact.key])
      .first();

    if (existing) {
      return this._table.update(existing.id, {
        value: fact.value,
        source: fact.source,
        updatedAt: fact.updatedAt ?? Date.now()
      });
    }
    return this._table.add({ ...fact, updatedAt: fact.updatedAt ?? Date.now() });
  }

  /**
   * Get all facts a character has about a specific member.
   * @param {string} characterId
   * @param {string} aboutMember
   * @returns {Promise<CharacterFactRecord[]>}
   */
  async getAboutMember(characterId, aboutMember) {
    return this._table
      .where({ characterId, aboutMember })
      .toArray();
  }

  /**
   * Get ALL facts owned by a character (about all members).
   * Used when building the full memory context for a prompt.
   * @param {string} characterId
   * @returns {Promise<CharacterFactRecord[]>}
   */
  async getAllForCharacter(characterId) {
    return this._table
      .where('characterId')
      .equals(characterId)
      .toArray();
  }

  /**
   * Count facts for a character. Used for memory capacity checks.
   * @param {string} characterId
   * @returns {Promise<number>}
   */
  async countForCharacter(characterId) {
    return this._table
      .where('characterId')
      .equals(characterId)
      .count();
  }

  /**
   * Delete the oldest N facts for a character. Used when memory capacity exceeded.
   * @param {string} characterId
   * @param {number} count - Number of oldest facts to prune
   * @returns {Promise<void>}
   */
  async pruneOldest(characterId, count) {
    const oldest = await this._table
      .where('characterId')
      .equals(characterId)
      .sortBy('updatedAt');

    const idsToDelete = oldest.slice(0, count).map(f => f.id);
    return this._table.bulkDelete(idsToDelete);
  }

  /**
   * Delete all facts for a character. Used when resetting a character.
   * @returns {Promise<void>}
   */
  async clearForCharacter(characterId) {
    return this._table
      .where('characterId')
      .equals(characterId)
      .delete();
  }

  /** @returns {Promise<void>} */
  async clear() {
    return this._table.clear();
  }
}
```

**Caller example (Chat Personas — fact extraction post-processing):**
```javascript
// In agents/character-agent.js — after generating a response:
import dataStore from '../storage/data-store.js';

const extractedFacts = [
  { aboutMember: 'Bala', key: 'occupation', value: 'software engineer' },
  { aboutMember: 'Bala', key: 'mood', value: 'had a bad day' }
];

for (const fact of extractedFacts) {
  await dataStore.characterFacts.save({
    characterId: this.config.id,   // e.g., 'vex'
    aboutMember: fact.aboutMember,
    key: fact.key,
    value: fact.value,
    source: messageId,
    updatedAt: Date.now()
  });
}
```

---

### 5.6 AffinityStore

```javascript
class AffinityStore {
  constructor(db) {
    this._table = db.affinity;
  }

  /**
   * Get a character's affinity toward a specific member.
   * @param {string} characterId
   * @param {string} aboutMember
   * @returns {Promise<AffinityRecord|undefined>}
   */
  async get(characterId, aboutMember) {
    return this._table
      .where('[characterId+aboutMember]')
      .equals([characterId, aboutMember])
      .first();
  }

  /**
   * Get all affinity records for a character (toward all members).
   * Used when building the "your feelings about people" prompt section.
   * @param {string} characterId
   * @returns {Promise<AffinityRecord[]>}
   */
  async getAllForCharacter(characterId) {
    return this._table
      .where('characterId')
      .equals(characterId)
      .toArray();
  }

  /**
   * Update or create an affinity record.
   * If the record exists (same characterId + aboutMember), it's updated.
   * If not, a new record is created with affinity starting at 0.0.
   * @param {string} characterId
   * @param {string} aboutMember
   * @param {Partial<AffinityRecord>} updates - Fields to update
   * @returns {Promise<void>}
   */
  async upsert(characterId, aboutMember, updates) {
    const existing = await this.get(characterId, aboutMember);

    if (existing) {
      return this._table.update(existing.id, {
        ...updates,
        updatedAt: Date.now()
      });
    }
    return this._table.add({
      characterId,
      aboutMember,
      affinity: 0.0,
      interactionCount: 0,
      lastInteraction: Date.now(),
      updatedAt: Date.now(),
      ...updates
    });
  }

  /**
   * Delete all affinity records for a character.
   * @param {string} characterId
   * @returns {Promise<void>}
   */
  async clearForCharacter(characterId) {
    return this._table
      .where('characterId')
      .equals(characterId)
      .delete();
  }

  /** @returns {Promise<void>} */
  async clear() {
    return this._table.clear();
  }
}
```

**Caller example (Chat Personas — affinity update after interaction):**
```javascript
// In agents/character-agent.js — post-processing:
const currentAffinity = await dataStore.affinity.get('vex', 'Bala');
const currentScore = currentAffinity?.affinity ?? 0.0;
const interactionCount = (currentAffinity?.interactionCount ?? 0) + 1;

// newScore computed by the agent's affinity math (see Chat Personas LLD)
const newScore = Math.max(-1.0, Math.min(1.0, currentScore + delta));

await dataStore.affinity.upsert('vex', 'Bala', {
  affinity: newScore,
  interactionCount,
  lastInteraction: Date.now()
});
```

---

### 5.7 EmbeddingStore

```javascript
class EmbeddingStore {
  constructor(db) {
    this._table = db.embeddings;
  }

  /**
   * Store an embedding vector for a message.
   * @param {EmbeddingRecord} record
   * @returns {Promise<string>} The messageId
   */
  async save(record) {
    return this._table.put(record);
  }

  /**
   * Get a single embedding by message ID.
   * @param {string} messageId
   * @returns {Promise<EmbeddingRecord|undefined>}
   */
  async getByMessageId(messageId) {
    return this._table.get(messageId);
  }

  /**
   * Check if an embedding exists for a message.
   * Used to avoid re-computing embeddings.
   * @param {string} messageId
   * @returns {Promise<boolean>}
   */
  async exists(messageId) {
    const count = await this._table.where('messageId').equals(messageId).count();
    return count > 0;
  }

  /**
   * Get all embeddings. Used by RAG retrieval for cosine similarity search.
   * WARNING: This loads ALL embeddings into memory. For large histories,
   * consider pagination or a streaming approach.
   * @returns {Promise<EmbeddingRecord[]>}
   */
  async getAll() {
    return this._table.toArray();
  }

  /**
   * Get embeddings within a time range. Used for scoped RAG retrieval.
   * @param {number} from
   * @param {number} to
   * @returns {Promise<EmbeddingRecord[]>}
   */
  async getByTimeRange(from, to) {
    return this._table
      .where('timestamp')
      .between(from, to, true, true)
      .toArray();
  }

  /**
   * Get total count. Used for storage stats.
   * @returns {Promise<number>}
   */
  async count() {
    return this._table.count();
  }

  /** @returns {Promise<void>} */
  async clear() {
    return this._table.clear();
  }
}
```

**Caller example (Chat Personas — RAG retrieval):**
```javascript
// In memory/rag.js — similarity search:
import dataStore from '../storage/data-store.js';

const allEmbeddings = await dataStore.embeddings.getAll();
// cosine similarity is computed in the Chat Personas module, not here
```

---

### 5.8 CharacterOverrideStore

```javascript
class CharacterOverrideStore {
  constructor(db) {
    this._table = db.character_overrides;
  }

  /**
   * Get overrides for a character. Returns undefined if no overrides set.
   * @param {string} characterId
   * @returns {Promise<CharacterOverrideRecord|undefined>}
   */
  async get(characterId) {
    return this._table.get(characterId);
  }

  /**
   * Save overrides for a character. Replaces any existing overrides.
   * @param {string} characterId
   * @param {Object} overrides - JSON blob of overridden config fields
   * @returns {Promise<string>} The characterId
   */
  async save(characterId, overrides) {
    return this._table.put({ characterId, overrides });
  }

  /**
   * Delete overrides for a character (reset to defaults).
   * @param {string} characterId
   * @returns {Promise<void>}
   */
  async delete(characterId) {
    return this._table.delete(characterId);
  }

  /**
   * Get overrides for all characters that have been customized.
   * @returns {Promise<CharacterOverrideRecord[]>}
   */
  async getAll() {
    return this._table.toArray();
  }

  /** @returns {Promise<void>} */
  async clear() {
    return this._table.clear();
  }
}
```

**Caller example (Chat Personas — loading effective config):**
```javascript
// In characters/personas.js — merging defaults with overrides:
import dataStore from '../storage/data-store.js';
import { DEFAULT_PERSONAS } from './defaults.js';

async function getEffectiveConfig(characterId) {
  const defaults = DEFAULT_PERSONAS[characterId];
  const override = await dataStore.characterOverrides.get(characterId);
  if (!override) return defaults;
  return deepMerge(defaults, override.overrides);
}
```

---

## 6. Public Interface Summary

The module exports a single default export: the `dataStore` singleton.

```javascript
// How any consumer imports and uses the Data Store:
import dataStore from '../storage/data-store.js';

// Access stores via getters:
dataStore.messages       // → MessageStore instance
dataStore.settings       // → SettingsStore instance
dataStore.characterFacts // → CharacterFactStore instance
dataStore.affinity       // → AffinityStore instance
dataStore.embeddings     // → EmbeddingStore instance
dataStore.characterOverrides // → CharacterOverrideStore instance

// Global operations:
dataStore.close()        // Close DB connection
dataStore.deleteAll()    // Wipe entire database
```

### Complete Method Reference

| Store | Method | Signature | Returns |
|---|---|---|---|
| **messages** | `save(msg)` | `(MessageRecord) → Promise<string>` | Message ID |
| | `getById(id)` | `(string) → Promise<MessageRecord?>` | |
| | `getRecent(count)` | `(number) → Promise<MessageRecord[]>` | Chronological |
| | `getByTimeRange(from, to)` | `(number, number) → Promise<MessageRecord[]>` | |
| | `getBySender(name)` | `(string) → Promise<MessageRecord[]>` | |
| | `count()` | `() → Promise<number>` | |
| | `clear()` | `() → Promise<void>` | |
| **settings** | `get(key)` | `(string) → Promise<*>` | Value or undefined |
| | `set(key, value)` | `(string, *) → Promise<string>` | |
| | `delete(key)` | `(string) → Promise<void>` | |
| | `getMultiple(keys)` | `(string[]) → Promise<Object>` | Key→Value map |
| | `setMultiple(pairs)` | `(Object) → Promise<void>` | |
| | `has(key)` | `(string) → Promise<boolean>` | |
| | `clear()` | `() → Promise<void>` | |
| **characterFacts** | `save(fact)` | `(CharacterFactRecord) → Promise<number>` | Upsert by compound key |
| | `getAboutMember(charId, member)` | `(string, string) → Promise<CharacterFactRecord[]>` | |
| | `getAllForCharacter(charId)` | `(string) → Promise<CharacterFactRecord[]>` | |
| | `countForCharacter(charId)` | `(string) → Promise<number>` | |
| | `pruneOldest(charId, count)` | `(string, number) → Promise<void>` | |
| | `clearForCharacter(charId)` | `(string) → Promise<void>` | |
| | `clear()` | `() → Promise<void>` | |
| **affinity** | `get(charId, member)` | `(string, string) → Promise<AffinityRecord?>` | |
| | `getAllForCharacter(charId)` | `(string) → Promise<AffinityRecord[]>` | |
| | `upsert(charId, member, updates)` | `(string, string, Partial) → Promise<void>` | Create or update |
| | `clearForCharacter(charId)` | `(string) → Promise<void>` | |
| | `clear()` | `() → Promise<void>` | |
| **embeddings** | `save(record)` | `(EmbeddingRecord) → Promise<string>` | |
| | `getByMessageId(id)` | `(string) → Promise<EmbeddingRecord?>` | |
| | `exists(id)` | `(string) → Promise<boolean>` | |
| | `getAll()` | `() → Promise<EmbeddingRecord[]>` | |
| | `getByTimeRange(from, to)` | `(number, number) → Promise<EmbeddingRecord[]>` | |
| | `count()` | `() → Promise<number>` | |
| | `clear()` | `() → Promise<void>` | |
| **characterOverrides** | `get(charId)` | `(string) → Promise<CharacterOverrideRecord?>` | |
| | `save(charId, overrides)` | `(string, Object) → Promise<string>` | |
| | `delete(charId)` | `(string) → Promise<void>` | |
| | `getAll()` | `() → Promise<CharacterOverrideRecord[]>` | |
| | `clear()` | `() → Promise<void>` | |

---

## 7. Cloud Migration Path

The Data Store module is designed so the storage engine can be swapped without changing
any consumer code. Here's how:

### Current Architecture

```
Consumer Modules ──► Store Classes ──► Dexie.js ──► IndexedDB
```

### Future Architecture

```
Consumer Modules ──► Store Classes ──► CloudEngine ──► REST API ──► Cloud DB
```

### What Changes During Migration

| Component | Changes? | Details |
|---|---|---|
| Consumer modules (UI, Orchestrator, etc.) | **No** | They only import `dataStore` and call store methods |
| Store class interfaces (method signatures) | **No** | Same methods, same parameter types, same return types |
| Store class internals | **Yes** | Replace `this._table.get()` with `fetch('/api/...')` |
| `db.js` | **Replaced** | Swap Dexie setup with cloud API client initialization |
| `data-store.js` constructor | **Modified** | Inject cloud engine instead of Dexie db |

### Migration Strategy

1. Create a `js/storage/cloud-engine.js` implementing the same table operations via REST API
2. Update `data-store.js` constructor to accept an engine parameter (or read from config)
3. Store classes internally switch from `this._table.method()` to `this._engine.method()`
4. All consumer modules remain completely untouched

```javascript
// Future: data-store.js with engine selection
import db from './db.js';
import { CloudEngine } from './cloud-engine.js';

class DataStore {
  constructor(engine) {
    // engine is either the Dexie db instance or a CloudEngine instance
    this._messages = new MessageStore(engine);
    // ...
  }
}

// Engine selected based on settings or environment
const engine = USE_CLOUD ? new CloudEngine(API_URL) : db;
const dataStore = new DataStore(engine);
export default dataStore;
```

---

## 8. Error Handling

The Data Store module does **not** swallow errors. All Dexie/IndexedDB errors propagate
as rejected Promises to the caller. Consumer modules are responsible for catching and
handling errors appropriate to their context.

Common errors that can surface:

| Error | Cause | Consumer's Responsibility |
|---|---|---|
| `Dexie.QuotaExceededError` | Browser storage quota exceeded | UI should show "storage full" warning |
| `Dexie.DatabaseClosedError` | DB accessed after close | App should re-open or show error |
| `Dexie.ConstraintError` | Unique index violation (shouldn't happen with upsert logic) | Log and investigate |
| `Dexie.NotFoundError` | Item doesn't exist | Caller handles undefined/null returns |

---

## 9. Consumer Module Summary

| Consumer Module | Stores Used | Purpose |
|---|---|---|
| **UI** | `messages`, `settings`, `characterOverrides` | Load chat history on startup, render messages, save/load settings, save character customizations |
| **Orchestrator** | `messages`, `settings` | Save all messages (human + bot), load recent history for dispatch payloads, read `max_depth` and `bot_response_probability` settings |
| **LLM Interface** | `settings` | Read `llm_backend`, `llm_model`, `api_key_encrypted`, `api_key_iv` |
| **Chat Personas** | `characterFacts`, `affinity`, `embeddings`, `characterOverrides`, `settings` | Read/write per-character facts, read/write affinity scores, store/retrieve embeddings for RAG, load character config overrides, read user profile for prompt injection |
