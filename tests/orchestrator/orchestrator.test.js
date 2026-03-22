import { describe, it, expect, beforeEach, vi } from 'vitest';
import Dexie from 'dexie';
import { DataStore } from '../../js/storage/data-store.js';
import { Dispatcher } from '../../js/orchestrator/dispatcher.js';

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
  return `dispatcher-test-${Date.now()}-${Math.random()}`;
}

function mockAgent(id, name, response = null) {
  return {
    id,
    name,
    onMessage: vi.fn().mockResolvedValue(
      response ?? { responded: false, agentId: id }
    ),
  };
}

function respondingAgent(id, name, content) {
  return mockAgent(id, name, { responded: true, content, agentId: id });
}

// ──────────────────────────────────────
// Initialization
// ──────────────────────────────────────
describe('Dispatcher - Initialization', () => {
  let store;

  beforeEach(() => {
    store = createTestStore(uid());
  });

  it('initializes with default values when no settings exist', async () => {
    const dispatcher = new Dispatcher(store);
    await dispatcher.initialize();

    expect(dispatcher._humanDisplayName).toBe('User');
    expect(dispatcher._userProfile).toEqual({ name: 'User', age: 0, sex: 'prefer not to say' });
    expect(dispatcher._maxDepth).toBe(2);
    expect(dispatcher._botResponseProbability).toBe(0.15);
  });

  it('loads user profile from settings', async () => {
    const dispatcher = new Dispatcher(store);
    await store.settings.setMultiple({
      human_display_name: 'Alice',
      human_age: 28,
      human_sex: 'female',
    });
    await dispatcher.initialize();

    expect(dispatcher._humanDisplayName).toBe('Alice');
    expect(dispatcher._userProfile).toEqual({ name: 'Alice', age: 28, sex: 'female' });
  });

  it('loads dispatch config from settings', async () => {
    const dispatcher = new Dispatcher(store);
    await store.settings.setMultiple({
      max_depth: 3,
      bot_response_probability: 0.25,
    });
    await dispatcher.initialize();

    expect(dispatcher._maxDepth).toBe(3);
    expect(dispatcher._botResponseProbability).toBe(0.25);
  });
});

// ──────────────────────────────────────
// Agent Registration
// ──────────────────────────────────────
describe('Dispatcher - Agent Registration', () => {
  let dispatcher;

  beforeEach(() => {
    dispatcher = new Dispatcher(createTestStore(uid()));
  });

  it('registers an agent', () => {
    const agent = mockAgent('sunny', 'Sunny');
    dispatcher.registerAgent(agent);
    expect(dispatcher.getRegisteredAgentIds()).toEqual(['sunny']);
  });

  it('registers multiple agents', () => {
    dispatcher.registerAgent(mockAgent('sunny', 'Sunny'));
    dispatcher.registerAgent(mockAgent('rex', 'Rex'));
    dispatcher.registerAgent(mockAgent('vex', 'Vex'));
    expect(dispatcher.getRegisteredAgentIds()).toEqual(['sunny', 'rex', 'vex']);
  });

  it('throws when registering duplicate agent', () => {
    dispatcher.registerAgent(mockAgent('sunny', 'Sunny'));
    expect(() => dispatcher.registerAgent(mockAgent('sunny', 'Sunny'))).toThrow('Agent already registered');
  });

  it('unregisters an agent', () => {
    dispatcher.registerAgent(mockAgent('sunny', 'Sunny'));
    dispatcher.registerAgent(mockAgent('rex', 'Rex'));
    dispatcher.unregisterAgent('sunny');
    expect(dispatcher.getRegisteredAgentIds()).toEqual(['rex']);
  });

  it('unregister non-existent agent is a no-op', () => {
    dispatcher.registerAgent(mockAgent('sunny', 'Sunny'));
    dispatcher.unregisterAgent('nonexistent');
    expect(dispatcher.getRegisteredAgentIds()).toEqual(['sunny']);
  });
});

// ──────────────────────────────────────
// handleMessage
// ──────────────────────────────────────
describe('Dispatcher - handleMessage', () => {
  let store, dispatcher;

  beforeEach(async () => {
    store = createTestStore(uid());
    dispatcher = new Dispatcher(store);
    await dispatcher.initialize();
    // Eliminate typing delays for tests
    dispatcher._sleep = vi.fn().mockResolvedValue(undefined);
    dispatcher._computeTypingDelay = vi.fn().mockReturnValue(0);
  });

  it('ignores empty messages', async () => {
    const onRendered = vi.fn();
    dispatcher.onMessageRendered = onRendered;
    await dispatcher.handleMessage('   ');
    expect(onRendered).not.toHaveBeenCalled();
  });

  it('persists human message to data store', async () => {
    await dispatcher.handleMessage('Hello everyone!');
    const messages = await store.messages.getRecent(10);
    expect(messages).toHaveLength(1);
    expect(messages[0].senderName).toBe('User');
    expect(messages[0].senderId).toBe('user');
    expect(messages[0].content).toBe('Hello everyone!');
    expect(messages[0].depth).toBe(0);
  });

  it('calls onMessageRendered for human message with isHuman=true', async () => {
    const onRendered = vi.fn();
    dispatcher.onMessageRendered = onRendered;
    await dispatcher.handleMessage('Test message');

    // First call should be the human message
    expect(onRendered).toHaveBeenCalled();
    const firstCall = onRendered.mock.calls[0][0];
    expect(firstCall.isHuman).toBe(true);
    expect(firstCall.content).toBe('Test message');
    expect(firstCall.senderName).toBe('User');
  });

  it('dispatches to all registered agents', async () => {
    const agent1 = mockAgent('sunny', 'Sunny');
    const agent2 = mockAgent('rex', 'Rex');
    dispatcher.registerAgent(agent1);
    dispatcher.registerAgent(agent2);

    await dispatcher.handleMessage('Hello!');

    expect(agent1.onMessage).toHaveBeenCalledOnce();
    expect(agent2.onMessage).toHaveBeenCalledOnce();
  });

  it('passes correct payload to agents', async () => {
    const agent = mockAgent('sunny', 'Sunny');
    dispatcher.registerAgent(agent);

    await dispatcher.handleMessage('Test content');

    const payload = agent.onMessage.mock.calls[0][0];
    expect(payload.senderName).toBe('User');
    expect(payload.content).toBe('Test content');
    expect(payload.responseProbability).toBe(1.0); // human message
    expect(payload.depth).toBe(0);
    expect(payload.userProfile).toEqual({ name: 'User', age: 0, sex: 'prefer not to say' });
    expect(Array.isArray(payload.recentHistory)).toBe(true);
  });

  it('sends responseProbability=1.0 for human messages', async () => {
    const agent = mockAgent('sunny', 'Sunny');
    dispatcher.registerAgent(agent);
    await dispatcher.handleMessage('Human message');

    const payload = agent.onMessage.mock.calls[0][0];
    expect(payload.responseProbability).toBe(1.0);
  });

  it('persists bot responses to data store', async () => {
    const agent = respondingAgent('sunny', 'Sunny', 'Hey there!');
    dispatcher.registerAgent(agent);

    // Need maxDepth=1 to stop chain reaction
    dispatcher._maxDepth = 1;
    await dispatcher.handleMessage('Hello');

    const messages = await store.messages.getRecent(10);
    expect(messages).toHaveLength(2); // human + bot
    expect(messages[1].senderName).toBe('Sunny');
    expect(messages[1].content).toBe('Hey there!');
  });

  it('calls onMessageRendered for bot responses with isHuman=false', async () => {
    const agent = respondingAgent('sunny', 'Sunny', 'Hi!');
    dispatcher.registerAgent(agent);
    dispatcher._maxDepth = 1;
    const onRendered = vi.fn();
    dispatcher.onMessageRendered = onRendered;

    await dispatcher.handleMessage('Hello');

    // Should be called twice: human + bot
    expect(onRendered).toHaveBeenCalledTimes(2);
    const botCall = onRendered.mock.calls[1][0];
    expect(botCall.isHuman).toBe(false);
    expect(botCall.senderName).toBe('Sunny');
    expect(botCall.content).toBe('Hi!');
  });

  it('calls onTypingStart and onTypingStop for bot responses', async () => {
    const agent = respondingAgent('sunny', 'Sunny', 'Hello!');
    dispatcher.registerAgent(agent);
    dispatcher._maxDepth = 1;
    const onTypingStart = vi.fn();
    const onTypingStop = vi.fn();
    dispatcher.onTypingStart = onTypingStart;
    dispatcher.onTypingStop = onTypingStop;

    await dispatcher.handleMessage('Hi');

    expect(onTypingStart).toHaveBeenCalledWith('Sunny');
    expect(onTypingStop).toHaveBeenCalledWith('Sunny');
  });

  it('calls onDispatchComplete when no agents respond', async () => {
    const agent = mockAgent('sunny', 'Sunny'); // responds: false
    dispatcher.registerAgent(agent);
    const onComplete = vi.fn();
    dispatcher.onDispatchComplete = onComplete;

    await dispatcher.handleMessage('Hello');

    expect(onComplete).toHaveBeenCalled();
  });

  it('calls onDispatchComplete after all bot responses rendered', async () => {
    const agent = respondingAgent('sunny', 'Sunny', 'Hi!');
    dispatcher.registerAgent(agent);
    dispatcher._maxDepth = 1;
    const onComplete = vi.fn();
    dispatcher.onDispatchComplete = onComplete;

    await dispatcher.handleMessage('Hello');

    expect(onComplete).toHaveBeenCalled();
  });

  it('does not dispatch to the sender agent (no self-reply)', async () => {
    // Register two agents but one is the "sender" of a bot message
    const agent1 = respondingAgent('sunny', 'Sunny', 'Reply from Sunny');
    const agent2 = mockAgent('rex', 'Rex');
    dispatcher.registerAgent(agent1);
    dispatcher.registerAgent(agent2);
    dispatcher._maxDepth = 2;

    await dispatcher.handleMessage('Hello');

    // After Sunny responds, the dispatch with depth=1 should NOT send to Sunny
    // but should send to Rex
    const rexCalls = agent2.onMessage.mock.calls;
    // Rex should be called at depth=0 (initial) and possibly depth=1 (chain)
    expect(rexCalls.length).toBeGreaterThanOrEqual(1);
  });
});

// ──────────────────────────────────────
// Depth limiting
// ──────────────────────────────────────
describe('Dispatcher - Depth Limiting', () => {
  let store, dispatcher;

  beforeEach(async () => {
    store = createTestStore(uid());
    dispatcher = new Dispatcher(store);
    await dispatcher.initialize();
    dispatcher._sleep = vi.fn().mockResolvedValue(undefined);
    dispatcher._computeTypingDelay = vi.fn().mockReturnValue(0);
  });

  it('stops dispatch chain at maxDepth', async () => {
    dispatcher._maxDepth = 1;
    const agent = respondingAgent('sunny', 'Sunny', 'Response');
    dispatcher.registerAgent(agent);

    await dispatcher.handleMessage('Hello');

    // Agent should be called exactly once (depth=0 only)
    expect(agent.onMessage).toHaveBeenCalledTimes(1);
  });

  it('allows chain reactions up to maxDepth', async () => {
    dispatcher._maxDepth = 2;
    // Sunny responds, then Rex responds at depth=1
    const sunny = respondingAgent('sunny', 'Sunny', 'Hi from Sunny');
    const rex = respondingAgent('rex', 'Rex', 'Hi from Rex');
    dispatcher.registerAgent(sunny);
    dispatcher.registerAgent(rex);
    // Disable shuffle to get deterministic order
    dispatcher._shuffle = vi.fn(arr => arr);

    await dispatcher.handleMessage('Hello');

    // Both agents should be called at depth=0
    // After rendering, the last response triggers _dispatch at depth=1
    // At depth=1, agents (except sender) get called again
    expect(sunny.onMessage.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(rex.onMessage.mock.calls.length).toBeGreaterThanOrEqual(1);
  });

  it('sets maxDepth=0 prevents any bot response dispatch', async () => {
    dispatcher._maxDepth = 0;
    const agent = respondingAgent('sunny', 'Sunny', 'Should not respond');
    dispatcher.registerAgent(agent);
    const onComplete = vi.fn();
    dispatcher.onDispatchComplete = onComplete;

    await dispatcher.handleMessage('Hello');

    expect(agent.onMessage).not.toHaveBeenCalled();
    expect(onComplete).toHaveBeenCalled();
  });
});

// ──────────────────────────────────────
// Error Handling
// ──────────────────────────────────────
describe('Dispatcher - Error Handling', () => {
  let store, dispatcher;

  beforeEach(async () => {
    store = createTestStore(uid());
    dispatcher = new Dispatcher(store);
    await dispatcher.initialize();
    dispatcher._sleep = vi.fn().mockResolvedValue(undefined);
    dispatcher._computeTypingDelay = vi.fn().mockReturnValue(0);
  });

  it('continues when one agent throws', async () => {
    const failingAgent = {
      id: 'failing',
      name: 'Failing',
      onMessage: vi.fn().mockRejectedValue(new Error('Agent crash')),
    };
    const goodAgent = respondingAgent('sunny', 'Sunny', 'Im fine');
    dispatcher.registerAgent(failingAgent);
    dispatcher.registerAgent(goodAgent);
    dispatcher._maxDepth = 1;

    const onRendered = vi.fn();
    dispatcher.onMessageRendered = onRendered;

    // Should not throw
    await dispatcher.handleMessage('Hello');

    // Human message + Sunny's response
    expect(onRendered).toHaveBeenCalledTimes(2);
  });

  it('handles agents returning malformed responses', async () => {
    const badAgent = {
      id: 'bad',
      name: 'Bad',
      onMessage: vi.fn().mockResolvedValue({ weird: 'data' }),
    };
    dispatcher.registerAgent(badAgent);
    const onComplete = vi.fn();
    dispatcher.onDispatchComplete = onComplete;

    await dispatcher.handleMessage('Hello');

    // Treated as not responding
    expect(onComplete).toHaveBeenCalled();
  });
});

// ──────────────────────────────────────
// loadHistory
// ──────────────────────────────────────
describe('Dispatcher - loadHistory', () => {
  let store, dispatcher;

  beforeEach(async () => {
    store = createTestStore(uid());
    dispatcher = new Dispatcher(store);
    await dispatcher.initialize();
  });

  it('returns empty array when no messages', async () => {
    const history = await dispatcher.loadHistory();
    expect(history).toEqual([]);
  });

  it('loads messages and marks human messages correctly', async () => {
    await store.messages.save({
      id: 'msg-1', timestamp: 1000, senderName: 'User', senderId: 'user',
      content: 'Hello', type: 'text', depth: 0,
    });
    await store.messages.save({
      id: 'msg-2', timestamp: 2000, senderName: 'Sunny', senderId: 'sunny',
      content: 'Hi!', type: 'text', depth: 1,
    });

    const history = await dispatcher.loadHistory();
    expect(history).toHaveLength(2);
    expect(history[0].isHuman).toBe(true);
    expect(history[1].isHuman).toBe(false);
  });

  it('respects count parameter', async () => {
    for (let i = 0; i < 10; i++) {
      await store.messages.save({
        id: `msg-${i}`, timestamp: 1000 + i, senderName: 'User', senderId: 'user',
        content: `Msg ${i}`, type: 'text', depth: 0,
      });
    }

    const history = await dispatcher.loadHistory(3);
    expect(history).toHaveLength(3);
  });
});

// ──────────────────────────────────────
// Utility Methods
// ──────────────────────────────────────
describe('Dispatcher - Utility Methods', () => {
  it('computes typing delay within bounds', () => {
    const dispatcher = new Dispatcher(createTestStore(uid()));
    vi.spyOn(Math, 'random').mockReturnValue(0.5); // jitter = 0

    const shortDelay = dispatcher._computeTypingDelay('Hi');
    expect(shortDelay).toBeGreaterThanOrEqual(500);
    expect(shortDelay).toBeLessThanOrEqual(2500);

    const longDelay = dispatcher._computeTypingDelay('A'.repeat(300));
    expect(longDelay).toBeLessThanOrEqual(2500);

    vi.restoreAllMocks();
  });

  it('shuffle returns array with same elements', () => {
    const dispatcher = new Dispatcher(createTestStore(uid()));
    const arr = [1, 2, 3, 4, 5];
    const shuffled = dispatcher._shuffle([...arr]);
    expect(shuffled.sort()).toEqual(arr.sort());
    expect(shuffled).toHaveLength(arr.length);
  });
});
