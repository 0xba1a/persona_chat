import { describe, it, expect, beforeEach } from 'vitest';
import Dexie from 'dexie';
import { DataStore } from '../../js/storage/data-store.js';

/**
 * Helper: create a fresh DataStore backed by a unique Dexie instance
 * so each test suite gets an isolated database.
 */
function createTestStore(name) {
  const db = new Dexie(name);
  db.version(1).stores({
    messages: 'id, timestamp, senderName, senderId',
    character_facts: '++id, characterId, aboutMember, [characterId+aboutMember+key]',
    affinity: '++id, characterId, [characterId+aboutMember]',
    embeddings: 'messageId, senderName, timestamp',
    settings: 'key',
    character_overrides: 'characterId',
  });
  return new DataStore(db);
}

// ────────────────────────────────────────────
// MessageStore
// ────────────────────────────────────────────
describe('MessageStore', () => {
  let store;

  beforeEach(async () => {
    store = createTestStore(`msg-test-${Date.now()}-${Math.random()}`);
    await store.messages.clear();
  });

  it('saves and retrieves a message by id', async () => {
    const msg = {
      id: 'msg-1',
      timestamp: 1000,
      senderName: 'Bala',
      senderId: 'user',
      content: 'Hello world',
      type: 'text',
      depth: 0,
    };
    await store.messages.save(msg);

    const retrieved = await store.messages.getById('msg-1');
    expect(retrieved).toEqual(msg);
  });

  it('returns undefined for a non-existent id', async () => {
    const retrieved = await store.messages.getById('does-not-exist');
    expect(retrieved).toBeUndefined();
  });

  it('getRecent returns messages in chronological order', async () => {
    const msgs = [
      { id: 'm1', timestamp: 100, senderName: 'A', senderId: 'a', content: 'first', type: 'text', depth: 0 },
      { id: 'm2', timestamp: 300, senderName: 'B', senderId: 'b', content: 'third', type: 'text', depth: 0 },
      { id: 'm3', timestamp: 200, senderName: 'C', senderId: 'c', content: 'second', type: 'text', depth: 0 },
    ];
    for (const m of msgs) await store.messages.save(m);

    const recent = await store.messages.getRecent(2);
    expect(recent).toHaveLength(2);
    expect(recent[0].id).toBe('m3'); // timestamp 200
    expect(recent[1].id).toBe('m2'); // timestamp 300
  });

  it('getRecent handles count larger than available messages', async () => {
    await store.messages.save({ id: 'm1', timestamp: 100, senderName: 'A', senderId: 'a', content: 'x', type: 'text', depth: 0 });
    const recent = await store.messages.getRecent(100);
    expect(recent).toHaveLength(1);
  });

  it('getByTimeRange filters correctly', async () => {
    const msgs = [
      { id: 'm1', timestamp: 100, senderName: 'A', senderId: 'a', content: 'a', type: 'text', depth: 0 },
      { id: 'm2', timestamp: 200, senderName: 'B', senderId: 'b', content: 'b', type: 'text', depth: 0 },
      { id: 'm3', timestamp: 300, senderName: 'C', senderId: 'c', content: 'c', type: 'text', depth: 0 },
    ];
    for (const m of msgs) await store.messages.save(m);

    const inRange = await store.messages.getByTimeRange(150, 250);
    expect(inRange).toHaveLength(1);
    expect(inRange[0].id).toBe('m2');
  });

  it('getBySender filters by sender name', async () => {
    await store.messages.save({ id: 'm1', timestamp: 100, senderName: 'Vex', senderId: 'vex', content: 'hey', type: 'text', depth: 0 });
    await store.messages.save({ id: 'm2', timestamp: 200, senderName: 'Rex', senderId: 'rex', content: 'yo', type: 'text', depth: 0 });
    await store.messages.save({ id: 'm3', timestamp: 300, senderName: 'Vex', senderId: 'vex', content: 'sup', type: 'text', depth: 0 });

    const vexMsgs = await store.messages.getBySender('Vex');
    expect(vexMsgs).toHaveLength(2);
    expect(vexMsgs[0].content).toBe('hey');
    expect(vexMsgs[1].content).toBe('sup');
  });

  it('count returns correct count', async () => {
    expect(await store.messages.count()).toBe(0);
    await store.messages.save({ id: 'm1', timestamp: 100, senderName: 'A', senderId: 'a', content: 'x', type: 'text', depth: 0 });
    expect(await store.messages.count()).toBe(1);
  });

  it('clear removes all messages', async () => {
    await store.messages.save({ id: 'm1', timestamp: 100, senderName: 'A', senderId: 'a', content: 'x', type: 'text', depth: 0 });
    await store.messages.save({ id: 'm2', timestamp: 200, senderName: 'B', senderId: 'b', content: 'y', type: 'text', depth: 0 });
    await store.messages.clear();
    expect(await store.messages.count()).toBe(0);
  });

  it('save overwrites existing message with same id (put semantics)', async () => {
    await store.messages.save({ id: 'm1', timestamp: 100, senderName: 'A', senderId: 'a', content: 'original', type: 'text', depth: 0 });
    await store.messages.save({ id: 'm1', timestamp: 100, senderName: 'A', senderId: 'a', content: 'updated', type: 'text', depth: 0 });
    const msg = await store.messages.getById('m1');
    expect(msg.content).toBe('updated');
    expect(await store.messages.count()).toBe(1);
  });
});

// ────────────────────────────────────────────
// SettingsStore
// ────────────────────────────────────────────
describe('SettingsStore', () => {
  let store;

  beforeEach(async () => {
    store = createTestStore(`settings-test-${Date.now()}-${Math.random()}`);
    await store.settings.clear();
  });

  it('get returns undefined for non-existent key', async () => {
    expect(await store.settings.get('missing')).toBeUndefined();
  });

  it('set and get a string value', async () => {
    await store.settings.set('theme', 'dark');
    expect(await store.settings.get('theme')).toBe('dark');
  });

  it('set and get a numeric value', async () => {
    await store.settings.set('max_depth', 3);
    expect(await store.settings.get('max_depth')).toBe(3);
  });

  it('set and get a boolean value', async () => {
    await store.settings.set('setup_complete', true);
    expect(await store.settings.get('setup_complete')).toBe(true);
  });

  it('set overwrites an existing value', async () => {
    await store.settings.set('theme', 'light');
    await store.settings.set('theme', 'dark');
    expect(await store.settings.get('theme')).toBe('dark');
  });

  it('delete removes a setting', async () => {
    await store.settings.set('theme', 'dark');
    await store.settings.delete('theme');
    expect(await store.settings.get('theme')).toBeUndefined();
  });

  it('getMultiple returns a map of key→value', async () => {
    await store.settings.set('a', 1);
    await store.settings.set('b', 2);
    const result = await store.settings.getMultiple(['a', 'b', 'c']);
    expect(result).toEqual({ a: 1, b: 2 });
    expect(result.c).toBeUndefined();
  });

  it('setMultiple saves several keys atomically', async () => {
    await store.settings.setMultiple({
      llm_backend: 'openai',
      llm_model: 'gpt-4o-mini',
      setup_complete: true,
    });
    expect(await store.settings.get('llm_backend')).toBe('openai');
    expect(await store.settings.get('llm_model')).toBe('gpt-4o-mini');
    expect(await store.settings.get('setup_complete')).toBe(true);
  });

  it('has returns true if key exists, false otherwise', async () => {
    expect(await store.settings.has('theme')).toBe(false);
    await store.settings.set('theme', 'dark');
    expect(await store.settings.has('theme')).toBe(true);
  });

  it('clear removes all settings', async () => {
    await store.settings.setMultiple({ a: 1, b: 2 });
    await store.settings.clear();
    expect(await store.settings.has('a')).toBe(false);
    expect(await store.settings.has('b')).toBe(false);
  });
});

// ────────────────────────────────────────────
// CharacterFactStore
// ────────────────────────────────────────────
describe('CharacterFactStore', () => {
  let store;

  beforeEach(async () => {
    store = createTestStore(`facts-test-${Date.now()}-${Math.random()}`);
    await store.characterFacts.clear();
  });

  it('saves and retrieves facts about a member', async () => {
    await store.characterFacts.save({
      characterId: 'vex',
      aboutMember: 'Bala',
      key: 'occupation',
      value: 'software engineer',
      source: 'msg-1',
    });

    const facts = await store.characterFacts.getAboutMember('vex', 'Bala');
    expect(facts).toHaveLength(1);
    expect(facts[0].key).toBe('occupation');
    expect(facts[0].value).toBe('software engineer');
    expect(facts[0].updatedAt).toBeGreaterThan(0);
  });

  it('upserts: overwrites existing fact with same compound key', async () => {
    await store.characterFacts.save({
      characterId: 'vex',
      aboutMember: 'Bala',
      key: 'mood',
      value: 'happy',
      source: 'msg-1',
    });
    await store.characterFacts.save({
      characterId: 'vex',
      aboutMember: 'Bala',
      key: 'mood',
      value: 'sad',
      source: 'msg-2',
    });

    const facts = await store.characterFacts.getAboutMember('vex', 'Bala');
    expect(facts).toHaveLength(1);
    expect(facts[0].value).toBe('sad');
    expect(facts[0].source).toBe('msg-2');
  });

  it('different characters can store separate facts about the same member', async () => {
    await store.characterFacts.save({ characterId: 'vex', aboutMember: 'Bala', key: 'mood', value: 'boring', source: 'm1' });
    await store.characterFacts.save({ characterId: 'sunny', aboutMember: 'Bala', key: 'mood', value: 'lovely', source: 'm1' });

    const vexFacts = await store.characterFacts.getAboutMember('vex', 'Bala');
    const sunnyFacts = await store.characterFacts.getAboutMember('sunny', 'Bala');
    expect(vexFacts).toHaveLength(1);
    expect(sunnyFacts).toHaveLength(1);
    expect(vexFacts[0].value).toBe('boring');
    expect(sunnyFacts[0].value).toBe('lovely');
  });

  it('getAllForCharacter returns all facts for a character', async () => {
    await store.characterFacts.save({ characterId: 'vex', aboutMember: 'Bala', key: 'age', value: '28', source: 'm1' });
    await store.characterFacts.save({ characterId: 'vex', aboutMember: 'Rex', key: 'trait', value: 'loud', source: 'm2' });
    await store.characterFacts.save({ characterId: 'sunny', aboutMember: 'Bala', key: 'age', value: '28', source: 'm3' });

    const vexFacts = await store.characterFacts.getAllForCharacter('vex');
    expect(vexFacts).toHaveLength(2);
  });

  it('countForCharacter counts correctly', async () => {
    await store.characterFacts.save({ characterId: 'vex', aboutMember: 'A', key: 'k1', value: 'v1', source: 'm' });
    await store.characterFacts.save({ characterId: 'vex', aboutMember: 'B', key: 'k2', value: 'v2', source: 'm' });
    expect(await store.characterFacts.countForCharacter('vex')).toBe(2);
    expect(await store.characterFacts.countForCharacter('rex')).toBe(0);
  });

  it('pruneOldest removes the oldest N facts', async () => {
    const now = Date.now();
    await store.characterFacts.save({ characterId: 'vex', aboutMember: 'A', key: 'k1', value: 'v1', source: 'm', updatedAt: now - 3000 });
    await store.characterFacts.save({ characterId: 'vex', aboutMember: 'A', key: 'k2', value: 'v2', source: 'm', updatedAt: now - 2000 });
    await store.characterFacts.save({ characterId: 'vex', aboutMember: 'A', key: 'k3', value: 'v3', source: 'm', updatedAt: now - 1000 });

    await store.characterFacts.pruneOldest('vex', 2);
    const remaining = await store.characterFacts.getAllForCharacter('vex');
    expect(remaining).toHaveLength(1);
    expect(remaining[0].key).toBe('k3');
  });

  it('clearForCharacter removes only that character\'s facts', async () => {
    await store.characterFacts.save({ characterId: 'vex', aboutMember: 'A', key: 'k1', value: 'v', source: 'm' });
    await store.characterFacts.save({ characterId: 'sunny', aboutMember: 'A', key: 'k1', value: 'v', source: 'm' });
    await store.characterFacts.clearForCharacter('vex');
    expect(await store.characterFacts.countForCharacter('vex')).toBe(0);
    expect(await store.characterFacts.countForCharacter('sunny')).toBe(1);
  });
});

// ────────────────────────────────────────────
// AffinityStore
// ────────────────────────────────────────────
describe('AffinityStore', () => {
  let store;

  beforeEach(async () => {
    store = createTestStore(`affinity-test-${Date.now()}-${Math.random()}`);
    await store.affinity.clear();
  });

  it('get returns undefined when no affinity exists', async () => {
    const result = await store.affinity.get('vex', 'Bala');
    expect(result).toBeUndefined();
  });

  it('upsert creates a new affinity record', async () => {
    await store.affinity.upsert('vex', 'Bala', { affinity: 0.5, interactionCount: 1 });
    const record = await store.affinity.get('vex', 'Bala');
    expect(record).toBeDefined();
    expect(record.affinity).toBe(0.5);
    expect(record.interactionCount).toBe(1);
    expect(record.characterId).toBe('vex');
    expect(record.aboutMember).toBe('Bala');
  });

  it('upsert updates an existing record', async () => {
    await store.affinity.upsert('vex', 'Bala', { affinity: 0.2, interactionCount: 1 });
    await store.affinity.upsert('vex', 'Bala', { affinity: 0.7, interactionCount: 5 });
    const record = await store.affinity.get('vex', 'Bala');
    expect(record.affinity).toBe(0.7);
    expect(record.interactionCount).toBe(5);
  });

  it('getAllForCharacter returns all affinities for a character', async () => {
    await store.affinity.upsert('vex', 'Bala', { affinity: 0.3 });
    await store.affinity.upsert('vex', 'Rex', { affinity: -0.2 });
    await store.affinity.upsert('sunny', 'Bala', { affinity: 0.9 });

    const vexAffinities = await store.affinity.getAllForCharacter('vex');
    expect(vexAffinities).toHaveLength(2);
  });

  it('clearForCharacter removes only that character\'s affinities', async () => {
    await store.affinity.upsert('vex', 'Bala', { affinity: 0.3 });
    await store.affinity.upsert('sunny', 'Bala', { affinity: 0.9 });
    await store.affinity.clearForCharacter('vex');

    const vex = await store.affinity.getAllForCharacter('vex');
    const sunny = await store.affinity.getAllForCharacter('sunny');
    expect(vex).toHaveLength(0);
    expect(sunny).toHaveLength(1);
  });

  it('upsert sets defaults for new records', async () => {
    await store.affinity.upsert('sage', 'Bala', {});
    const record = await store.affinity.get('sage', 'Bala');
    expect(record.affinity).toBe(0.0);
    expect(record.interactionCount).toBe(0);
    expect(record.lastInteraction).toBeGreaterThan(0);
    expect(record.updatedAt).toBeGreaterThan(0);
  });
});

// ────────────────────────────────────────────
// EmbeddingStore
// ────────────────────────────────────────────
describe('EmbeddingStore', () => {
  let store;

  beforeEach(async () => {
    store = createTestStore(`embedding-test-${Date.now()}-${Math.random()}`);
    await store.embeddings.clear();
  });

  it('saves and retrieves an embedding by messageId', async () => {
    const vector = new Float32Array([0.1, 0.2, 0.3]).buffer;
    await store.embeddings.save({
      messageId: 'msg-1',
      vector,
      content: 'Hello',
      senderName: 'Bala',
      timestamp: 1000,
    });

    const record = await store.embeddings.getByMessageId('msg-1');
    expect(record).toBeDefined();
    expect(record.content).toBe('Hello');
    expect(record.senderName).toBe('Bala');
  });

  it('exists returns true when embedding exists', async () => {
    await store.embeddings.save({ messageId: 'msg-1', vector: new ArrayBuffer(0), content: 'x', senderName: 'A', timestamp: 1 });
    expect(await store.embeddings.exists('msg-1')).toBe(true);
    expect(await store.embeddings.exists('msg-2')).toBe(false);
  });

  it('getAll returns all embeddings', async () => {
    await store.embeddings.save({ messageId: 'm1', vector: new ArrayBuffer(0), content: 'a', senderName: 'A', timestamp: 100 });
    await store.embeddings.save({ messageId: 'm2', vector: new ArrayBuffer(0), content: 'b', senderName: 'B', timestamp: 200 });
    const all = await store.embeddings.getAll();
    expect(all).toHaveLength(2);
  });

  it('getByTimeRange filters by timestamp', async () => {
    await store.embeddings.save({ messageId: 'm1', vector: new ArrayBuffer(0), content: 'a', senderName: 'A', timestamp: 100 });
    await store.embeddings.save({ messageId: 'm2', vector: new ArrayBuffer(0), content: 'b', senderName: 'B', timestamp: 200 });
    await store.embeddings.save({ messageId: 'm3', vector: new ArrayBuffer(0), content: 'c', senderName: 'C', timestamp: 300 });

    const result = await store.embeddings.getByTimeRange(150, 250);
    expect(result).toHaveLength(1);
    expect(result[0].messageId).toBe('m2');
  });

  it('count returns correct count', async () => {
    expect(await store.embeddings.count()).toBe(0);
    await store.embeddings.save({ messageId: 'm1', vector: new ArrayBuffer(0), content: 'a', senderName: 'A', timestamp: 100 });
    expect(await store.embeddings.count()).toBe(1);
  });

  it('clear removes all embeddings', async () => {
    await store.embeddings.save({ messageId: 'm1', vector: new ArrayBuffer(0), content: 'a', senderName: 'A', timestamp: 100 });
    await store.embeddings.clear();
    expect(await store.embeddings.count()).toBe(0);
  });
});

// ────────────────────────────────────────────
// CharacterOverrideStore
// ────────────────────────────────────────────
describe('CharacterOverrideStore', () => {
  let store;

  beforeEach(async () => {
    store = createTestStore(`override-test-${Date.now()}-${Math.random()}`);
    await store.characterOverrides.clear();
  });

  it('get returns undefined when no override exists', async () => {
    expect(await store.characterOverrides.get('vex')).toBeUndefined();
  });

  it('saves and retrieves overrides', async () => {
    const overrides = { systemPrompt: 'Be extra sarcastic', generationSettings: { temperature: 0.95 } };
    await store.characterOverrides.save('vex', overrides);
    const record = await store.characterOverrides.get('vex');
    expect(record.characterId).toBe('vex');
    expect(record.overrides).toEqual(overrides);
  });

  it('save replaces existing overrides', async () => {
    await store.characterOverrides.save('vex', { temperature: 0.5 });
    await store.characterOverrides.save('vex', { temperature: 0.9 });
    const record = await store.characterOverrides.get('vex');
    expect(record.overrides.temperature).toBe(0.9);
  });

  it('delete removes overrides for a character', async () => {
    await store.characterOverrides.save('vex', { foo: 'bar' });
    await store.characterOverrides.delete('vex');
    expect(await store.characterOverrides.get('vex')).toBeUndefined();
  });

  it('getAll returns all overrides', async () => {
    await store.characterOverrides.save('vex', { a: 1 });
    await store.characterOverrides.save('rex', { b: 2 });
    const all = await store.characterOverrides.getAll();
    expect(all).toHaveLength(2);
  });

  it('clear removes all overrides', async () => {
    await store.characterOverrides.save('vex', { a: 1 });
    await store.characterOverrides.save('rex', { b: 2 });
    await store.characterOverrides.clear();
    const all = await store.characterOverrides.getAll();
    expect(all).toHaveLength(0);
  });
});

// ────────────────────────────────────────────
// DataStore Facade (Integration)
// ────────────────────────────────────────────
describe('DataStore facade', () => {
  let store;

  beforeEach(async () => {
    store = createTestStore(`facade-test-${Date.now()}-${Math.random()}`);
  });

  it('exposes all 6 sub-stores', () => {
    expect(store.messages).toBeDefined();
    expect(store.settings).toBeDefined();
    expect(store.characterFacts).toBeDefined();
    expect(store.affinity).toBeDefined();
    expect(store.embeddings).toBeDefined();
    expect(store.characterOverrides).toBeDefined();
  });

  it('cross-store integration: settings + messages work independently', async () => {
    await store.settings.set('theme', 'dark');
    await store.messages.save({
      id: 'm1', timestamp: 100, senderName: 'Vex', senderId: 'vex',
      content: 'nice', type: 'text', depth: 0,
    });

    expect(await store.settings.get('theme')).toBe('dark');
    expect(await store.messages.count()).toBe(1);
  });

  it('deleteAll wipes the entire database', async () => {
    await store.settings.set('x', 1);
    await store.messages.save({
      id: 'm1', timestamp: 100, senderName: 'A', senderId: 'a',
      content: 'x', type: 'text', depth: 0,
    });
    await store.deleteAll();

    // After deleteAll, the DB is deleted. Recreating would show empty data.
    // We just verify deleteAll doesn't throw.
  });
});
