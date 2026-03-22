import { describe, it, expect, beforeEach, vi } from 'vitest';
import Dexie from 'dexie';
import { DataStore } from '../../js/storage/data-store.js';
import { DEFAULT_PERSONAS, getEffectiveConfig } from '../../js/characters/personas.js';
import { computeEngageScore, buildPrompt, affinityToLabel } from '../../js/agents/agent-pipeline.js';
import { extractFacts, pruneFacts } from '../../js/memory/fact-store.js';
import { updateAffinity, decayAffinities } from '../../js/memory/affinity.js';
import { cosineSimilarity } from '../../js/memory/embeddings.js';
import { CharacterAgent } from '../../js/agents/character-agent.js';

// ── Test helpers ──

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

function uid() {
  return `test-${Date.now()}-${Math.random()}`;
}

function mockProvider(chatResponse = '{"content": "Hello!"}') {
  return {
    chat: vi.fn().mockResolvedValue({ content: chatResponse }),
    stream: vi.fn(),
    isAvailable: vi.fn().mockReturnValue(true),
    getModelInfo: vi.fn().mockReturnValue({ contextWindow: 8192 }),
    initialize: vi.fn(),
    dispose: vi.fn(),
  };
}

const basePayload = {
  senderName: 'Alice',
  content: 'Hello everyone!',
  responseProbability: 1.0,
  recentHistory: [],
  depth: 0,
  userProfile: { name: 'Alice', age: 25, sex: 'female' },
};

// ──────────────────────────────────────
// DEFAULT_PERSONAS
// ──────────────────────────────────────
describe('DEFAULT_PERSONAS', () => {
  it('defines exactly 5 characters', () => {
    const ids = Object.keys(DEFAULT_PERSONAS);
    expect(ids).toEqual(['sunny', 'rex', 'vex', 'doofus', 'sage']);
  });

  it('each persona has required fields', () => {
    for (const [id, persona] of Object.entries(DEFAULT_PERSONAS)) {
      expect(persona.id).toBe(id);
      expect(persona.name).toBeTruthy();
      expect(persona.avatar).toBeTruthy();
      expect(persona.accentColor).toBeTruthy();
      expect(persona.systemPrompt).toBeTruthy();
      expect(persona.responseTendency).toBeDefined();
      expect(persona.generationSettings).toBeDefined();
      expect(persona.memorySettings).toBeDefined();
    }
  });

  it('each persona has responseTendency with required properties', () => {
    for (const persona of Object.values(DEFAULT_PERSONAS)) {
      const rt = persona.responseTendency;
      expect(rt.baseRate).toBeGreaterThan(0);
      expect(rt.baseRate).toBeLessThanOrEqual(1);
      expect(Array.isArray(rt.interestTopics)).toBe(true);
      expect(Array.isArray(rt.disinterestTopics)).toBe(true);
      expect(typeof rt.affinityInfluence).toBe('number');
      expect(typeof rt.silenceThreshold).toBe('number');
    }
  });

  it('each persona has generationSettings with required properties', () => {
    for (const persona of Object.values(DEFAULT_PERSONAS)) {
      const gs = persona.generationSettings;
      expect(typeof gs.temperature).toBe('number');
      expect(typeof gs.topP).toBe('number');
      expect(typeof gs.maxTokens).toBe('number');
    }
  });

  it('each persona has memorySettings with required properties', () => {
    for (const persona of Object.values(DEFAULT_PERSONAS)) {
      const ms = persona.memorySettings;
      expect(typeof ms.factExtractionPrompt).toBe('string');
      expect(typeof ms.memoryCapacity).toBe('number');
      expect(typeof ms.affinityDecayRate).toBe('number');
      expect(typeof ms.affinityGrowthRate).toBe('number');
    }
  });
});

// ──────────────────────────────────────
// getEffectiveConfig
// ──────────────────────────────────────
describe('getEffectiveConfig', () => {
  let store;

  beforeEach(() => {
    store = createTestStore(uid());
  });

  it('returns defaults when no overrides exist', async () => {
    const config = await getEffectiveConfig('sunny', store);
    expect(config.name).toBe('Sunny');
    expect(config.responseTendency.baseRate).toBe(0.75);
  });

  it('merges overrides at leaf level', async () => {
    await store.characterOverrides.save('sunny', {
      responseTendency: { baseRate: 0.5 },
    });
    const config = await getEffectiveConfig('sunny', store);
    expect(config.responseTendency.baseRate).toBe(0.5);
    // Other responseTendency fields preserved
    expect(config.responseTendency.silenceThreshold).toBe(0.25);
  });

  it('throws for unknown character', async () => {
    await expect(getEffectiveConfig('unknown_char', store)).rejects.toThrow('Unknown character');
  });

  it('replaces arrays in overrides instead of merging', async () => {
    await store.characterOverrides.save('rex', {
      responseTendency: { interestTopics: ['custom_topic'] },
    });
    const config = await getEffectiveConfig('rex', store);
    expect(config.responseTendency.interestTopics).toEqual(['custom_topic']);
  });
});

// ──────────────────────────────────────
// computeEngageScore
// ──────────────────────────────────────
describe('computeEngageScore', () => {
  it('returns a score based on inputs', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5); // jitter = 0
    const score = computeEngageScore({
      responseProbability: 1.0,
      baseRate: 0.75,
      interestTopics: [],
      disinterestTopics: [],
      affinityScore: 0.0,
      affinityInfluence: 0.3,
      messageContent: 'Hello!',
    });
    // 1.0 * 0.75 * 1.0 + 0 + 0 = 0.75
    expect(score).toBeCloseTo(0.75, 1);
    vi.restoreAllMocks();
  });

  it('boosts score when interest topics match', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const score = computeEngageScore({
      responseProbability: 1.0,
      baseRate: 0.75,
      interestTopics: ['feelings', 'goals'],
      disinterestTopics: [],
      affinityScore: 0.0,
      affinityInfluence: 0.3,
      messageContent: 'I have some feelings about my goals',
    });
    // topicRelevance = 1.0 + 2*0.15 = 1.3
    // 1.0 * 0.75 * 1.3 = 0.975
    expect(score).toBeCloseTo(0.975, 1);
    vi.restoreAllMocks();
  });

  it('reduces score when disinterest topics match', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const score = computeEngageScore({
      responseProbability: 1.0,
      baseRate: 0.75,
      interestTopics: [],
      disinterestTopics: ['technical', 'math'],
      affinityScore: 0.0,
      affinityInfluence: 0.3,
      messageContent: 'Let me explain the technical math',
    });
    // topicRelevance = 1.0 - 2*0.15 = 0.7
    // 1.0 * 0.75 * 0.7 = 0.525
    expect(score).toBeCloseTo(0.525, 1);
    vi.restoreAllMocks();
  });

  it('adds affinity bonus when positive', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const score = computeEngageScore({
      responseProbability: 1.0,
      baseRate: 0.75,
      interestTopics: [],
      disinterestTopics: [],
      affinityScore: 0.8,
      affinityInfluence: 0.3,
      messageContent: 'Hello!',
    });
    // 0.75 + (0.8 * 0.3) = 0.75 + 0.24 = 0.99
    expect(score).toBeCloseTo(0.99, 1);
    vi.restoreAllMocks();
  });

  it('reduces score with negative affinity', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const score = computeEngageScore({
      responseProbability: 1.0,
      baseRate: 0.75,
      interestTopics: [],
      disinterestTopics: [],
      affinityScore: -0.5,
      affinityInfluence: 0.3,
      messageContent: 'Hello!',
    });
    // 0.75 + (-0.5 * 0.3) = 0.75 - 0.15 = 0.60
    expect(score).toBeCloseTo(0.60, 1);
    vi.restoreAllMocks();
  });

  it('scales with responseProbability (bot vs human)', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const humanScore = computeEngageScore({
      responseProbability: 1.0,
      baseRate: 0.75,
      interestTopics: [],
      disinterestTopics: [],
      affinityScore: 0,
      affinityInfluence: 0,
      messageContent: 'Hi',
    });
    const botScore = computeEngageScore({
      responseProbability: 0.15,
      baseRate: 0.75,
      interestTopics: [],
      disinterestTopics: [],
      affinityScore: 0,
      affinityInfluence: 0,
      messageContent: 'Hi',
    });
    expect(humanScore).toBeGreaterThan(botScore);
    vi.restoreAllMocks();
  });
});

// ──────────────────────────────────────
// affinityToLabel
// ──────────────────────────────────────
describe('affinityToLabel', () => {
  it('maps scores to correct labels', () => {
    expect(affinityToLabel(0.9)).toBe('very fond');
    expect(affinityToLabel(0.7)).toBe('very fond');
    expect(affinityToLabel(0.5)).toBe('quite fond');
    expect(affinityToLabel(0.3)).toBe('quite fond');
    expect(affinityToLabel(0.2)).toBe('mildly positive');
    expect(affinityToLabel(0.1)).toBe('mildly positive');
    expect(affinityToLabel(0.0)).toBe('neutral');
    expect(affinityToLabel(-0.05)).toBe('neutral');
    expect(affinityToLabel(-0.2)).toBe('mildly annoyed');
    expect(affinityToLabel(-0.3)).toBe('mildly annoyed');
    expect(affinityToLabel(-0.5)).toBe('dislike');
    expect(affinityToLabel(-0.8)).toBe('strongly dislike');
    expect(affinityToLabel(-1.0)).toBe('strongly dislike');
  });
});

// ──────────────────────────────────────
// buildPrompt
// ──────────────────────────────────────
describe('buildPrompt', () => {
  const config = DEFAULT_PERSONAS.sunny;
  const userProfile = { name: 'TestUser', age: 30, sex: 'male' };

  it('includes system prompt as first message', () => {
    const messages = buildPrompt({
      config,
      userProfile,
      senderName: 'TestUser',
      content: 'Hello!',
      recentHistory: [],
      facts: [],
      affinities: [],
      ragContext: [],
      modelContextWindow: 8192,
    });

    expect(messages[0].role).toBe('system');
    expect(messages[0].content).toContain('You are Sunny');
  });

  it('includes user profile in system message', () => {
    const messages = buildPrompt({
      config,
      userProfile,
      senderName: 'TestUser',
      content: 'Hi',
      recentHistory: [],
      facts: [],
      affinities: [],
      ragContext: [],
      modelContextWindow: 8192,
    });

    expect(messages[0].content).toContain('TestUser');
    expect(messages[0].content).toContain('Age: 30');
    expect(messages[0].content).toContain('Sex: male');
  });

  it('includes facts in system message when present', () => {
    const facts = [
      { aboutMember: 'Alice', key: 'hobby', value: 'painting' },
      { aboutMember: 'Alice', key: 'pet', value: 'cat named Whiskers' },
    ];
    const messages = buildPrompt({
      config,
      userProfile,
      senderName: 'Alice',
      content: 'Hi',
      recentHistory: [],
      facts,
      affinities: [],
      ragContext: [],
      modelContextWindow: 8192,
    });

    expect(messages[0].content).toContain('About Alice:');
    expect(messages[0].content).toContain('hobby: painting');
    expect(messages[0].content).toContain('pet: cat named Whiskers');
  });

  it('includes affinity info in system message', () => {
    const affinities = [
      { aboutMember: 'Bob', affinity: 0.8 },
    ];
    const messages = buildPrompt({
      config,
      userProfile,
      senderName: 'Bob',
      content: 'Hey',
      recentHistory: [],
      facts: [],
      affinities,
      ragContext: [],
      modelContextWindow: 8192,
    });

    expect(messages[0].content).toContain('Bob: very fond');
  });

  it('includes RAG context in system message', () => {
    const ragContext = [
      { senderName: 'Alice', content: 'I love hiking' },
    ];
    const messages = buildPrompt({
      config,
      userProfile,
      senderName: 'Alice',
      content: 'What should I do this weekend?',
      recentHistory: [],
      facts: [],
      affinities: [],
      ragContext,
      modelContextWindow: 8192,
    });

    expect(messages[0].content).toContain('Alice: "I love hiking"');
  });

  it('appends current message as the last user message', () => {
    const messages = buildPrompt({
      config,
      userProfile,
      senderName: 'Alice',
      content: 'What do you think?',
      recentHistory: [],
      facts: [],
      affinities: [],
      ragContext: [],
      modelContextWindow: 8192,
    });

    const lastMsg = messages[messages.length - 1];
    expect(lastMsg.role).toBe('user');
    expect(lastMsg.content).toBe('Alice: What do you think?');
  });

  it('maps history messages to correct roles', () => {
    const recentHistory = [
      { senderName: 'Alice', content: 'Hi everyone' },
      { senderName: 'Sunny', content: 'Hey Alice!' },
      { senderName: 'Bob', content: 'What up' },
    ];
    const messages = buildPrompt({
      config,
      userProfile,
      senderName: 'Alice',
      content: 'New message',
      recentHistory,
      facts: [],
      affinities: [],
      ragContext: [],
      modelContextWindow: 8192,
    });

    // system + 3 history + 1 current = 5
    expect(messages.length).toBe(5);
    expect(messages[1].role).toBe('user');
    expect(messages[1].content).toContain('Alice:');
    expect(messages[2].role).toBe('assistant'); // Sunny's own message
    expect(messages[3].role).toBe('user');
    expect(messages[3].content).toContain('Bob:');
  });

  it('includes response instruction in system message', () => {
    const messages = buildPrompt({
      config,
      userProfile,
      senderName: 'Alice',
      content: 'Hi',
      recentHistory: [],
      facts: [],
      affinities: [],
      ragContext: [],
      modelContextWindow: 8192,
    });

    expect(messages[0].content).toContain('Respond as Sunny');
    expect(messages[0].content).toContain('[SILENT]');
  });
});

// ──────────────────────────────────────
// extractFacts
// ──────────────────────────────────────
describe('extractFacts', () => {
  let store;

  beforeEach(() => {
    store = createTestStore(uid());
  });

  it('extracts and saves facts from LLM response', async () => {
    const provider = mockProvider(
      JSON.stringify([
        { aboutMember: 'Alice', key: 'hobby', value: 'painting' },
        { aboutMember: 'Alice', key: 'pet', value: 'dog' },
      ])
    );
    const config = DEFAULT_PERSONAS.sunny;
    const recentHistory = [{ senderName: 'Alice', content: 'I like painting with my dog around' }];

    await extractFacts(config, provider, store, 'Alice', 'I like painting with my dog', recentHistory);

    const facts = await store.characterFacts.getAllForCharacter('sunny');
    expect(facts).toHaveLength(2);
    expect(facts.find(f => f.key === 'hobby').value).toBe('painting');
    expect(facts.find(f => f.key === 'pet').value).toBe('dog');
  });

  it('skips when LLM returns invalid JSON', async () => {
    const provider = mockProvider('This is not JSON at all');
    const config = DEFAULT_PERSONAS.sunny;

    await extractFacts(config, provider, store, 'Alice', 'Something', []);

    const facts = await store.characterFacts.getAllForCharacter('sunny');
    expect(facts).toHaveLength(0);
  });

  it('skips when LLM returns empty array', async () => {
    const provider = mockProvider('[]');
    const config = DEFAULT_PERSONAS.sunny;

    await extractFacts(config, provider, store, 'Alice', 'Something', []);

    const facts = await store.characterFacts.getAllForCharacter('sunny');
    expect(facts).toHaveLength(0);
  });

  it('skips facts with missing fields', async () => {
    const provider = mockProvider(
      JSON.stringify([
        { aboutMember: 'Alice', key: 'hobby', value: 'painting' },
        { aboutMember: 'Alice', key: 'pet' }, // missing value
        { key: 'name', value: 'Bob' }, // missing aboutMember
      ])
    );
    const config = DEFAULT_PERSONAS.sunny;

    await extractFacts(config, provider, store, 'Alice', 'Something', []);

    const facts = await store.characterFacts.getAllForCharacter('sunny');
    expect(facts).toHaveLength(1);
    expect(facts[0].key).toBe('hobby');
  });

  it('calls provider.chat with correct structure', async () => {
    const provider = mockProvider('[]');
    const config = DEFAULT_PERSONAS.sunny;

    await extractFacts(config, provider, store, 'Alice', 'Hello world', []);

    expect(provider.chat).toHaveBeenCalledOnce();
    const [prompt, settings] = provider.chat.mock.calls[0];
    expect(prompt[0].role).toBe('system');
    expect(prompt[0].content).toContain('Sunny');
    expect(prompt[1].role).toBe('user');
    expect(prompt[1].content).toContain('Alice');
    expect(settings.temperature).toBe(0.3);
  });
});

// ──────────────────────────────────────
// pruneFacts
// ──────────────────────────────────────
describe('pruneFacts', () => {
  let store;

  beforeEach(() => {
    store = createTestStore(uid());
  });

  it('does nothing when under capacity', async () => {
    const config = { ...DEFAULT_PERSONAS.vex, memorySettings: { ...DEFAULT_PERSONAS.vex.memorySettings, memoryCapacity: 5 } };

    await store.characterFacts.save({ characterId: 'vex', aboutMember: 'A', key: 'k1', value: 'v1', source: '', updatedAt: 100 });
    await store.characterFacts.save({ characterId: 'vex', aboutMember: 'A', key: 'k2', value: 'v2', source: '', updatedAt: 200 });

    await pruneFacts(config, store);

    const count = await store.characterFacts.countForCharacter('vex');
    expect(count).toBe(2);
  });

  it('prunes oldest when over capacity', async () => {
    const config = { ...DEFAULT_PERSONAS.vex, memorySettings: { ...DEFAULT_PERSONAS.vex.memorySettings, memoryCapacity: 2 } };

    await store.characterFacts.save({ characterId: 'vex', aboutMember: 'A', key: 'k1', value: 'oldest', source: '', updatedAt: 100 });
    await store.characterFacts.save({ characterId: 'vex', aboutMember: 'A', key: 'k2', value: 'middle', source: '', updatedAt: 200 });
    await store.characterFacts.save({ characterId: 'vex', aboutMember: 'A', key: 'k3', value: 'newest', source: '', updatedAt: 300 });

    await pruneFacts(config, store);

    const remaining = await store.characterFacts.getAllForCharacter('vex');
    expect(remaining).toHaveLength(2);
    expect(remaining.find(f => f.value === 'oldest')).toBeUndefined();
  });
});

// ──────────────────────────────────────
// updateAffinity
// ──────────────────────────────────────
describe('updateAffinity', () => {
  let store;

  beforeEach(() => {
    store = createTestStore(uid());
  });

  it('creates new affinity record on positive sentiment', async () => {
    const provider = mockProvider(JSON.stringify({ sentiment: 'positive', intensity: 0.8 }));
    const config = DEFAULT_PERSONAS.sunny;

    await updateAffinity(config, provider, store, 'Alice', 'You are amazing!');

    const result = await store.affinity.get('sunny', 'Alice');
    expect(result).toBeDefined();
    // delta = 1 * 0.8 * 0.08 (affinityGrowthRate) = 0.064
    expect(result.affinity).toBeCloseTo(0.064, 2);
    expect(result.interactionCount).toBe(1);
  });

  it('creates new affinity record on negative sentiment', async () => {
    const provider = mockProvider(JSON.stringify({ sentiment: 'negative', intensity: 0.5 }));
    const config = DEFAULT_PERSONAS.sunny;

    await updateAffinity(config, provider, store, 'Bob', 'You are terrible');

    const result = await store.affinity.get('sunny', 'Bob');
    expect(result).toBeDefined();
    // delta = -1 * 0.5 * 0.08 = -0.04
    expect(result.affinity).toBeCloseTo(-0.04, 2);
  });

  it('increments interaction count on subsequent updates', async () => {
    const provider = mockProvider(JSON.stringify({ sentiment: 'positive', intensity: 0.5 }));
    const config = DEFAULT_PERSONAS.sunny;

    await updateAffinity(config, provider, store, 'Alice', 'Hey');
    await updateAffinity(config, provider, store, 'Alice', 'Hey again');

    const result = await store.affinity.get('sunny', 'Alice');
    expect(result.interactionCount).toBe(2);
  });

  it('clamps affinity to [-1, +1]', async () => {
    const provider = mockProvider(JSON.stringify({ sentiment: 'positive', intensity: 1.0 }));
    const config = DEFAULT_PERSONAS.sunny;

    // Set initial affinity close to max
    await store.affinity.upsert('sunny', 'Alice', { affinity: 0.98, interactionCount: 10, lastInteraction: Date.now() });

    await updateAffinity(config, provider, store, 'Alice', 'Wonderful!');

    const result = await store.affinity.get('sunny', 'Alice');
    expect(result.affinity).toBeLessThanOrEqual(1.0);
  });

  it('does nothing on invalid JSON response', async () => {
    const provider = mockProvider('not json');
    const config = DEFAULT_PERSONAS.sunny;

    await updateAffinity(config, provider, store, 'Alice', 'Hello');

    const result = await store.affinity.get('sunny', 'Alice');
    expect(result).toBeUndefined();
  });

  it('does nothing on neutral sentiment', async () => {
    const provider = mockProvider(JSON.stringify({ sentiment: 'neutral', intensity: 0.5 }));
    const config = DEFAULT_PERSONAS.sunny;

    await updateAffinity(config, provider, store, 'Alice', 'meh');

    const result = await store.affinity.get('sunny', 'Alice');
    // delta = 0 * 0.5 * 0.08 = 0 → affinity = 0
    expect(result.affinity).toBeCloseTo(0.0, 2);
  });
});

// ──────────────────────────────────────
// decayAffinities
// ──────────────────────────────────────
describe('decayAffinities', () => {
  let store;

  beforeEach(() => {
    store = createTestStore(uid());
  });

  it('does not decay affinities less than 1 hour old', async () => {
    const config = DEFAULT_PERSONAS.sunny;
    await store.affinity.upsert('sunny', 'Alice', {
      affinity: 0.5,
      interactionCount: 5,
      lastInteraction: Date.now() - 30 * 60 * 1000, // 30 min ago
    });

    await decayAffinities(config, store);

    const result = await store.affinity.get('sunny', 'Alice');
    expect(result.affinity).toBe(0.5); // unchanged
  });

  it('decays positive affinities toward 0 after enough time', async () => {
    const config = DEFAULT_PERSONAS.sunny;
    await store.affinity.upsert('sunny', 'Alice', {
      affinity: 0.5,
      interactionCount: 5,
      lastInteraction: Date.now() - 10 * 60 * 60 * 1000, // 10 hours ago
    });

    await decayAffinities(config, store);

    const result = await store.affinity.get('sunny', 'Alice');
    // decayAmount = 0.005 * 10 = 0.05 → 0.5 - 0.05 = 0.45
    expect(result.affinity).toBeCloseTo(0.45, 2);
    expect(result.affinity).toBeLessThan(0.5);
  });

  it('decays negative affinities toward 0', async () => {
    const config = DEFAULT_PERSONAS.sunny;
    await store.affinity.upsert('sunny', 'Bob', {
      affinity: -0.5,
      interactionCount: 3,
      lastInteraction: Date.now() - 10 * 60 * 60 * 1000,
    });

    await decayAffinities(config, store);

    const result = await store.affinity.get('sunny', 'Bob');
    // decayAmount = 0.005 * 10 = 0.05 → -0.5 + 0.05 = -0.45
    expect(result.affinity).toBeCloseTo(-0.45, 2);
    expect(result.affinity).toBeGreaterThan(-0.5);
  });

  it('does not overshoot past 0', async () => {
    const config = DEFAULT_PERSONAS.sunny;
    await store.affinity.upsert('sunny', 'Alice', {
      affinity: 0.01,
      interactionCount: 1,
      lastInteraction: Date.now() - 100 * 60 * 60 * 1000, // 100 hours ago
    });

    await decayAffinities(config, store);

    const result = await store.affinity.get('sunny', 'Alice');
    // decayAmount = 0.005 * 100 = 0.5, would go to -0.49, but clamped to 0
    expect(result.affinity).toBe(0);
  });
});

// ──────────────────────────────────────
// cosineSimilarity
// ──────────────────────────────────────
describe('cosineSimilarity', () => {
  it('returns 1 for identical vectors', () => {
    const vec = new Float32Array([1, 2, 3]).buffer;
    expect(cosineSimilarity(vec, vec)).toBeCloseTo(1.0, 5);
  });

  it('returns -1 for opposite vectors', () => {
    const a = new Float32Array([1, 0, 0]).buffer;
    const b = new Float32Array([-1, 0, 0]).buffer;
    expect(cosineSimilarity(a, b)).toBeCloseTo(-1.0, 5);
  });

  it('returns 0 for orthogonal vectors', () => {
    const a = new Float32Array([1, 0, 0]).buffer;
    const b = new Float32Array([0, 1, 0]).buffer;
    expect(cosineSimilarity(a, b)).toBeCloseTo(0.0, 5);
  });

  it('handles arbitrary vectors', () => {
    const a = new Float32Array([1, 2, 3]).buffer;
    const b = new Float32Array([4, 5, 6]).buffer;
    // dot=32, normA=14, normB=77, similarity=32/sqrt(14*77)
    const expected = 32 / Math.sqrt(14 * 77);
    expect(cosineSimilarity(a, b)).toBeCloseTo(expected, 5);
  });
});

// ──────────────────────────────────────
// CharacterAgent (integration)
// ──────────────────────────────────────
describe('CharacterAgent', () => {
  let store;

  beforeEach(() => {
    store = createTestStore(uid());
  });

  it('constructs with correct config', () => {
    const config = DEFAULT_PERSONAS.sunny;
    const provider = mockProvider();
    const agent = new CharacterAgent(config, provider, store);

    expect(agent.id).toBe('sunny');
    expect(agent.name).toBe('Sunny');
    expect(agent.config).toBe(config);
  });

  it('returns responded:false when engage score is below threshold', async () => {
    // Use sage (silenceThreshold: 0.4, baseRate: 0.4)
    // With responseProbability: 0.15 (bot), score ≈ 0.15 * 0.4 = 0.06 << 0.4
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const config = DEFAULT_PERSONAS.sage;
    const provider = mockProvider();

    // Mock retrieveRelevant and getEmbeddingPipeline since they need Transformers.js
    const agent = new CharacterAgent(config, provider, store);

    const result = await agent.onMessage({
      ...basePayload,
      responseProbability: 0.15,
    });

    expect(result.responded).toBe(false);
    expect(result.agentId).toBe('sage');
    expect(provider.chat).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('returns responded:true with content when engage score passes', async () => {
    // Force high engagement by using 0.5 jitter and high responseProbability
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const config = DEFAULT_PERSONAS.doofus; // baseRate: 0.8, silenceThreshold: 0.2

    // We need to mock the modules that require Transformers.js
    // Use a provider that returns a simple response
    const provider = mockProvider('Hey there! That sounds cool!');

    // Mock the retrieveRelevant import in character-agent
    // Since retrieveRelevant needs Transformers.js, we mock at dataStore level
    // For a simpler test: we use a high engagement score and mock the provider
    const agent = new CharacterAgent(config, provider, store);

    // We need to mock retrieveRelevant since it needs the embedding pipeline
    // Let's override _postProcess to avoid needing Transformers.js
    agent._postProcess = vi.fn();

    // The retrieveRelevant call in the onMessage path also needs mocking.
    // Let's use a module-level approach: import and mock
    const ragModule = await import('../../js/memory/rag.js');
    vi.spyOn(ragModule, 'retrieveRelevant').mockResolvedValue([]);

    const result = await agent.onMessage({
      ...basePayload,
      responseProbability: 1.0,
    });

    expect(result.responded).toBe(true);
    expect(result.content).toBe('Hey there! That sounds cool!');
    expect(result.agentId).toBe('doofus');
    expect(provider.chat).toHaveBeenCalledOnce();

    vi.restoreAllMocks();
  });

  it('updateConfig changes the agent config', () => {
    const config = DEFAULT_PERSONAS.sunny;
    const provider = mockProvider();
    const agent = new CharacterAgent(config, provider, store);

    const newConfig = { ...config, name: 'Sunny v2' };
    agent.updateConfig(newConfig);

    expect(agent.name).toBe('Sunny v2');
    expect(agent.config).toBe(newConfig);
  });

  it('calls provider.chat with buildPrompt output when responding', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const config = DEFAULT_PERSONAS.doofus;
    const provider = mockProvider('Cool response');
    const agent = new CharacterAgent(config, provider, store);
    agent._postProcess = vi.fn();

    const ragModule = await import('../../js/memory/rag.js');
    vi.spyOn(ragModule, 'retrieveRelevant').mockResolvedValue([]);

    await agent.onMessage({
      ...basePayload,
      responseProbability: 1.0,
    });

    const [messages, generationSettings] = provider.chat.mock.calls[0];

    // Messages should start with system prompt
    expect(messages[0].role).toBe('system');
    expect(messages[0].content).toContain('Doofus');

    // Last message should be the user's
    const lastMsg = messages[messages.length - 1];
    expect(lastMsg.role).toBe('user');
    expect(lastMsg.content).toContain('Alice');

    // Generation settings from config
    expect(generationSettings).toEqual(config.generationSettings);

    vi.restoreAllMocks();
  });
});
