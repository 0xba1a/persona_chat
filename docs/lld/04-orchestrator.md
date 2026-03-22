# Module 4: Orchestrator — Low-Level Design

> **Module**: Orchestrator
> **Files**: `js/orchestrator/dispatcher.js`
> **Dependencies**: Data Store module (messages, settings), Chat Personas module (CharacterAgent)
> **Consumers**: UI module (calls `handleMessage()`, receives render callbacks)
> **HLD Reference**: Section 6 — Orchestrator (Message Dispatcher)

---

## 1. Module Overview

The Orchestrator is a **thin message dispatcher**. It broadcasts every message to all
registered character agents, assigns response probability weights, sequences responses
with natural delays, and manages the feedback loop (bot responses triggering further
bot responses, depth-limited).

**Key design principle:** The Orchestrator does **not** decide who speaks, build prompts,
or manage memory. It only routes messages and coordinates timing. It is the **only component
that knows which chat member is the human user**.

---

## 2. Responsibilities & Boundaries

### This Module Does

- Accept messages from the UI (human) and from agent responses (bots)
- Persist all messages to the Data Store
- Broadcast messages to all registered `CharacterAgent` instances
- Assign `responseProbability` weight based on sender (human vs. bot)
- Strip human/bot metadata before dispatching (identity masking)
- Sequence agent responses with randomized typing delays
- Manage the chain-reaction depth counter to prevent infinite loops
- Load user profile and recent history for dispatch payloads
- Emit callbacks to the UI for rendering messages and typing indicators

### This Module Does NOT Do

- Decide which characters should respond (agents decide for themselves)
- Build LLM prompts or inject memory/affinity (agents handle their own context)
- Know about character personalities, moods, or affinities
- Perform fact extraction or affinity updates (agents do post-processing)
- Render anything in the DOM (it calls UI callbacks)

### Interface Boundary

```
┌──────────────────────────────────────────────────────────┐
│                    UI Module                             │
│                                                          │
│  // UI calls dispatcher when human sends a message:      │
│  dispatcher.handleMessage(content);                      │
│                                                          │
│  // UI registers callbacks for rendering:                │
│  dispatcher.onMessageRendered = (msg) => { ... };        │
│  dispatcher.onTypingStart = (charName) => { ... };       │
│  dispatcher.onTypingStop = (charName) => { ... };        │
└──────────────────────────┬───────────────────────────────┘
                           │
                ┌──────────▼──────────┐
                │    Orchestrator     │  ◄── THIS MODULE
                │    (Dispatcher)     │
                └──┬──────────────┬───┘
                   │              │
         ┌─────────▼────┐  ┌─────▼──────────┐
         │  Data Store  │  │  Chat Personas  │
         │  (messages,  │  │  (agents[].     │
         │   settings)  │  │   onMessage())  │
         └──────────────┘  └────────────────┘
```

---

## 3. File Structure

```
js/orchestrator/
└── dispatcher.js    # Dispatcher class — the entire orchestrator in one file
```

Single file because the orchestrator is intentionally thin. No sub-modules needed.

---

## 4. Data Structures

### 4.1 Dispatch Payload

The object sent to each `CharacterAgent.onMessage()`. Constructed by the Dispatcher.

```javascript
/**
 * @typedef {Object} DispatchPayload
 * @property {string}          senderName            - Display name of message author
 * @property {string}          content               - Message text
 * @property {number}          responseProbability    - Orchestrator-assigned weight (0.0 to 1.0)
 * @property {MessageRecord[]} recentHistory          - Last N messages for context
 * @property {number}          depth                  - Chain reaction depth counter
 * @property {UserProfile}     userProfile            - { name, age, sex }
 */
```

### 4.2 Queued Response

Internal structure for managing response sequencing.

```javascript
/**
 * @typedef {Object} QueuedResponse
 * @property {string} agentId     - Character ID that generated this response
 * @property {string} agentName   - Character display name
 * @property {string} content     - Response text
 * @property {number} depth       - The depth at which this response was generated
 * @property {number} delay       - Randomized delay (ms) before rendering
 */
```

### 4.3 Rendered Message

The object passed to the UI's `onMessageRendered` callback.

```javascript
/**
 * @typedef {Object} RenderedMessage
 * @property {string} id          - UUID
 * @property {string} senderName  - Display name
 * @property {string} senderId    - Character ID or 'user'
 * @property {string} content     - Message text
 * @property {number} timestamp   - Unix timestamp (ms)
 * @property {string} type        - 'text'
 * @property {number} depth       - Chain depth
 * @property {boolean} isHuman    - True if this is the human user's message
 */
```

---

## 5. Detailed Component Design

### 5.1 Dispatcher Class (`dispatcher.js`)

```javascript
// js/orchestrator/dispatcher.js
import dataStore from '../storage/data-store.js';

export class Dispatcher {

  constructor() {
    // ── Agent Registry ──
    this._agents = [];         // CharacterAgent[] — registered agents

    // ── Human Identity ──
    this._humanUserId = 'user';
    this._humanDisplayName = null;  // Set during initialization
    this._userProfile = null;       // { name, age, sex }

    // ── Configuration ──
    this._maxDepth = 2;             // Max chain reaction depth
    this._botResponseProbability = 0.15;  // Base probability for bot-to-bot
    this._historyCount = 15;        // Number of recent messages to include in payload

    // ── State ──
    this._isProcessing = false;     // Prevents overlapping dispatch cycles
    this._responseQueue = [];       // QueuedResponse[] — pending responses to render

    // ── UI Callbacks (set by the UI module) ──

    /**
     * Called when a message should be rendered in the chat.
     * @type {function(RenderedMessage): void}
     */
    this.onMessageRendered = null;

    /**
     * Called when a character starts "typing".
     * @type {function(string): void}  — receives character display name
     */
    this.onTypingStart = null;

    /**
     * Called when a character stops "typing".
     * @type {function(string): void}  — receives character display name
     */
    this.onTypingStop = null;

    /**
     * Called when all agents have finished responding (dispatch cycle complete).
     * UI can re-enable the input bar.
     * @type {function(): void}
     */
    this.onDispatchComplete = null;
  }

  // ─────────────────────────────────────────────
  // INITIALIZATION
  // ─────────────────────────────────────────────

  /**
   * Initialize the dispatcher. Must be called before handleMessage().
   * Loads user profile and configuration from the Data Store.
   *
   * @returns {Promise<void>}
   */
  async initialize() {
    const settings = await dataStore.settings.getMultiple([
      'human_display_name', 'human_age', 'human_sex',
      'max_depth', 'bot_response_probability'
    ]);

    this._humanDisplayName = settings.human_display_name ?? 'User';
    this._userProfile = {
      name: this._humanDisplayName,
      age: settings.human_age ?? 0,
      sex: settings.human_sex ?? 'prefer not to say'
    };
    this._maxDepth = settings.max_depth ?? 2;
    this._botResponseProbability = settings.bot_response_probability ?? 0.15;
  }

  // ─────────────────────────────────────────────
  // AGENT REGISTRATION
  // ─────────────────────────────────────────────

  /**
   * Register a character agent with the dispatcher.
   * Called during app bootstrap for each character.
   *
   * @param {CharacterAgent} agent - Must have .id, .name, and .onMessage()
   */
  registerAgent(agent) {
    if (this._agents.some(a => a.id === agent.id)) {
      throw new Error(`Agent already registered: ${agent.id}`);
    }
    this._agents.push(agent);
  }

  /**
   * Unregister a character agent.
   * @param {string} agentId
   */
  unregisterAgent(agentId) {
    this._agents = this._agents.filter(a => a.id !== agentId);
  }

  /**
   * Get all registered agent IDs. Used by UI sidebar.
   * @returns {string[]}
   */
  getRegisteredAgentIds() {
    return this._agents.map(a => a.id);
  }

  // ─────────────────────────────────────────────
  // MESSAGE HANDLING (PUBLIC INTERFACE)
  // ─────────────────────────────────────────────

  /**
   * Handle a new message from the human user.
   *
   * ──── INTERFACE BOUNDARY: UI → Orchestrator ────
   * This is the ONLY method the UI calls to send a message.
   * The UI does not interact with agents or the Data Store for messaging.
   *
   * @param {string} content - The message text the human typed
   * @returns {Promise<void>}
   */
  async handleMessage(content) {
    if (!content.trim()) return;

    // ── 1. Create and persist the human's message ──
    const messageRecord = {
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      senderName: this._humanDisplayName,
      senderId: this._humanUserId,
      content: content.trim(),
      type: 'text',
      depth: 0
    };

    await dataStore.messages.save(messageRecord);

    // ── 2. Notify UI to render the human's message ──
    this.onMessageRendered?.({
      ...messageRecord,
      isHuman: true
    });

    // ── 3. Dispatch to all agents ──
    await this._dispatch(messageRecord, 0);
  }

  // ─────────────────────────────────────────────
  // INTERNAL: DISPATCH PIPELINE
  // ─────────────────────────────────────────────

  /**
   * Core dispatch loop. Broadcasts a message to all agents,
   * collects responses, sequences them, and recursively dispatches
   * agent responses (if depth allows).
   *
   * @param {MessageRecord} message - The message to broadcast
   * @param {number}        depth   - Current chain depth
   * @private
   */
  async _dispatch(message, depth) {
    // Depth gate: stop if max depth reached
    if (depth >= this._maxDepth) {
      this.onDispatchComplete?.();
      return;
    }

    // Determine response probability based on sender type
    const isHuman = message.senderId === this._humanUserId;
    const responseProbability = isHuman ? 1.0 : this._botResponseProbability;

    // Load recent history for context
    const recentHistory = await dataStore.messages.getRecent(this._historyCount);

    // Build the dispatch payload (identity-masked: no senderId, no isHuman flag)
    const payload = {
      senderName: message.senderName,
      content: message.content,
      responseProbability,
      recentHistory,
      depth,
      userProfile: this._userProfile
    };

    // ── Broadcast to all agents (except the sender if it's a bot) ──
    const responsePromises = this._agents
      .filter(agent => agent.id !== message.senderId) // Don't dispatch to self
      .map(agent => this._invokeAgent(agent, payload));

    // Collect all agent responses (some will respond, some will be silent)
    const results = await Promise.allSettled(responsePromises);

    // Filter to agents that decided to respond
    const responses = results
      .filter(r => r.status === 'fulfilled' && r.value?.responded)
      .map(r => r.value);

    // Log any agent errors (but don't crash)
    results
      .filter(r => r.status === 'rejected')
      .forEach(r => console.error('Agent error:', r.reason));

    // ── Sequence and render responses ──
    if (responses.length > 0) {
      await this._sequenceResponses(responses, depth);
    } else {
      this.onDispatchComplete?.();
    }
  }

  /**
   * Invoke a single agent's onMessage(). Wraps the call with error handling.
   *
   * ──── INTERFACE BOUNDARY: Orchestrator → Chat Personas ────
   * This is where the Orchestrator calls into the Chat Personas module.
   *
   * @param {CharacterAgent} agent
   * @param {DispatchPayload} payload
   * @returns {Promise<AgentResponse>}
   * @private
   */
  async _invokeAgent(agent, payload) {
    return agent.onMessage(payload);
  }

  /**
   * Sequence and render agent responses with natural typing delays.
   * Each response is rendered one at a time with a simulated "typing" pause.
   * After rendering, each response is re-dispatched (with depth + 1).
   *
   * @param {AgentResponse[]} responses
   * @param {number} currentDepth
   * @private
   */
  async _sequenceResponses(responses, currentDepth) {
    // Randomize order for variety
    const shuffled = this._shuffle([...responses]);

    for (let i = 0; i < shuffled.length; i++) {
      const response = shuffled[i];
      const agent = this._agents.find(a => a.id === response.agentId);
      if (!agent) continue;

      // ── Show typing indicator ──
      this.onTypingStart?.(agent.name);

      // ── Simulate typing delay (500ms - 2000ms based on response length) ──
      const typingDelay = this._computeTypingDelay(response.content);
      await this._sleep(typingDelay);

      // ── Hide typing indicator ──
      this.onTypingStop?.(agent.name);

      // ── Create and persist the bot's message ──
      const botMessage = {
        id: crypto.randomUUID(),
        timestamp: Date.now(),
        senderName: agent.name,
        senderId: agent.id,
        content: response.content,
        type: 'text',
        depth: currentDepth + 1
      };

      await dataStore.messages.save(botMessage);

      // ── Notify UI to render ──
      this.onMessageRendered?.({
        ...botMessage,
        isHuman: false
      });

      // ── Re-dispatch this bot's response (feedback loop) ──
      // This triggers other bots to potentially react, with depth + 1
      // Run asynchronously — don't await here to avoid blocking
      // the current sequence
      if (currentDepth + 1 < this._maxDepth) {
        // Queue the next dispatch cycle after all current responses are rendered
        if (i === shuffled.length - 1) {
          // Last response in this batch — start new dispatch cycle
          await this._dispatch(botMessage, currentDepth + 1);
        }
      }
    }

    // If no recursive dispatch happened, signal completion
    if (currentDepth + 1 >= this._maxDepth) {
      this.onDispatchComplete?.();
    }
  }

  // ─────────────────────────────────────────────
  // INTERNAL: UTILITY METHODS
  // ─────────────────────────────────────────────

  /**
   * Compute a realistic typing delay based on message length.
   * @param {string} content
   * @returns {number} Delay in milliseconds (500 - 2500)
   * @private
   */
  _computeTypingDelay(content) {
    // Base delay + proportional to message length
    const baseDelay = 500;
    const perCharDelay = 10; // ~10ms per character
    const maxDelay = 2500;
    const jitter = (Math.random() - 0.5) * 400; // ±200ms randomness

    return Math.min(maxDelay, baseDelay + content.length * perCharDelay + jitter);
  }

  /**
   * Fisher-Yates shuffle.
   * @param {Array} array
   * @returns {Array}
   * @private
   */
  _shuffle(array) {
    for (let i = array.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
  }

  /**
   * Promise-based sleep.
   * @param {number} ms
   * @returns {Promise<void>}
   * @private
   */
  _sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  // ─────────────────────────────────────────────
  // HISTORY LOADING (FOR UI STARTUP)
  // ─────────────────────────────────────────────

  /**
   * Load existing chat history from the Data Store.
   * Called by the UI during app startup to render previous messages.
   *
   * @param {number} [count=50] - Number of recent messages to load
   * @returns {Promise<RenderedMessage[]>}
   */
  async loadHistory(count = 50) {
    const messages = await dataStore.messages.getRecent(count);

    return messages.map(msg => ({
      ...msg,
      isHuman: msg.senderId === this._humanUserId
    }));
  }
}
```

---

## 6. Public Interface Summary

### Exports from `js/orchestrator/dispatcher.js`

| Export | Type | Purpose |
|---|---|---|
| `Dispatcher` | Class | The orchestrator — one instance per app |

### Dispatcher Methods

| Method | Signature | Returns | Description |
|---|---|---|---|
| `initialize()` | `() → Promise<void>` | | Load user profile + settings |
| `registerAgent(agent)` | `(CharacterAgent) → void` | | Add an agent to the dispatch list |
| `unregisterAgent(id)` | `(string) → void` | | Remove an agent |
| `getRegisteredAgentIds()` | `() → string[]` | Agent IDs | For UI sidebar |
| `handleMessage(content)` | `(string) → Promise<void>` | | **UI calls this** to send a human message |
| `loadHistory(count?)` | `(number?) → Promise<RenderedMessage[]>` | Chat history | For UI startup rendering |

### Dispatcher Callbacks (Set by UI)

| Callback | Signature | When Invoked |
|---|---|---|
| `onMessageRendered` | `(RenderedMessage) → void` | Every time a message (human or bot) should appear in the chat |
| `onTypingStart` | `(string) → void` | When a character starts "typing" (receives character name) |
| `onTypingStop` | `(string) → void` | When a character stops "typing" |
| `onDispatchComplete` | `() → void` | When all agents have finished responding for a dispatch cycle |

---

## 7. Flow Diagrams

### 7.1 Human Sends a Message

```
UI: user types "I had a bad day" and presses Enter
│
├── UI calls: dispatcher.handleMessage("I had a bad day")
│
│   ┌─ Dispatcher ──────────────────────────────────────────┐
│   │                                                        │
│   │  1. Create MessageRecord { senderId: 'user', depth: 0 }│
│   │  2. Save to Data Store                                 │
│   │  3. Call onMessageRendered({ ..., isHuman: true })     │
│   │  4. _dispatch(message, depth=0)                        │
│   │     │                                                  │
│   │     │  responseProbability = 1.0 (human message)       │
│   │     │  Load 15 recent messages from Data Store         │
│   │     │  Build payload (no senderId, no isHuman flag)    │
│   │     │                                                  │
│   │     ├──► agent.onMessage(payload) for Sunny            │
│   │     ├──► agent.onMessage(payload) for Rex              │
│   │     ├──► agent.onMessage(payload) for Vex              │
│   │     ├──► agent.onMessage(payload) for Doofus           │
│   │     └──► agent.onMessage(payload) for Sage             │
│   │          │                                             │
│   │     Collect results:                                   │
│   │       Sunny: { responded: true, content: "..." }       │
│   │       Rex:   { responded: true, content: "..." }       │
│   │       Vex:   { responded: false }                      │
│   │       Doofus:{ responded: true, content: "..." }       │
│   │       Sage:  { responded: false }                      │
│   │          │                                             │
│   │     _sequenceResponses([Sunny, Rex, Doofus], depth=0)  │
│   │       ├── onTypingStart("Doofus")                      │
│   │       │   sleep(800ms)                                 │
│   │       │   onTypingStop("Doofus")                       │
│   │       │   Save Doofus message, onMessageRendered(...)  │
│   │       ├── onTypingStart("Sunny")                       │
│   │       │   sleep(1200ms)                                │
│   │       │   ... render Sunny's message ...               │
│   │       └── onTypingStart("Rex")                         │
│   │           sleep(1500ms)                                │
│   │           ... render Rex's message ...                 │
│   │           │                                            │
│   │           └── _dispatch(Rex's message, depth=1)        │
│   │               (bot-to-bot, responseProbability=0.15)   │
│   │               Most agents stay silent.                 │
│   │               Maybe Vex fires back at Rex (depth=2)    │
│   │               depth=2 >= maxDepth → stop               │
│   │               onDispatchComplete()                     │
│   └────────────────────────────────────────────────────────┘
│
└── UI re-enables input bar (via onDispatchComplete callback)
```

### 7.2 Identity Masking Detail

```
Orchestrator knows:
  message.senderId = 'user'    ← PRIVATE (never sent to agents)
  message.senderName = 'Bala'  ← PUBLIC

What agents receive:
  payload = {
    senderName: 'Bala',              ← Just a name, could be anyone
    content: 'I had a bad day',
    responseProbability: 1.0,        ← Agent doesn't know WHY this is 1.0
    recentHistory: [...],
    depth: 0,
    userProfile: { name, age, sex }  ← Context, not an identity marker
  }

  // Notice: NO senderId, NO isHuman flag, NO 'user' identifier
```

---

## 8. Configuration

All dispatcher configuration is read from the Data Store at initialization time.
Can be changed at runtime via the UI settings panel.

| Setting | Data Store Key | Default | Description |
|---|---|---|---|
| Max depth | `max_depth` | `2` | Max chain reaction depth (0 = bots never react to bots) |
| Bot probability | `bot_response_probability` | `0.15` | Base probability for bot-to-bot responses |
| History count | (hardcoded) | `15` | Number of recent messages included in dispatch payload |

---

## 9. Error Handling

| Error Scenario | Handling |
|---|---|
| Agent throws during `onMessage()` | `Promise.allSettled()` catches it; logged, other agents unaffected |
| Data Store write fails | Error propagates to `handleMessage()` caller (UI) |
| All agents stay silent | `onDispatchComplete()` called normally — valid scenario |
| Agent returns malformed response | `?.responded` check guards against it; treated as silent |

The dispatcher never crashes the app. Individual agent failures are isolated via
`Promise.allSettled()` and logged. The dispatch cycle continues with whichever
agents succeeded.
