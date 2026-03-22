# Module 3: Chat Personas — Low-Level Design

> **Module**: Chat Personas
> **Files**: `js/characters/personas.js`, `js/agents/character-agent.js`, `js/agents/agent-pipeline.js`, `js/memory/fact-store.js`, `js/memory/affinity.js`, `js/memory/embeddings.js`, `js/memory/rag.js`
> **Dependencies**: Data Store module, LLM Interface module
> **Consumers**: Orchestrator module (registers agents, dispatches messages)
> **HLD Reference**: Section 4 (Characters), Section 7 (Memory System)

---

## 1. Module Overview

The Chat Personas module encapsulates everything about an individual character agent:
its personality definition, autonomous decision-making, response generation, private
memory, affinity scoring, and RAG retrieval. Each character is an **independent agent**
that receives dispatched messages and autonomously decides whether to respond.

**Key design principle:** A `CharacterAgent` is a self-contained unit. It receives a
message payload from the Orchestrator, and either returns a response string or signals
silence. The Orchestrator never reaches into the agent's internals — it only calls
`agent.onMessage(payload)`.

---

## 2. Responsibilities & Boundaries

### This Module Does

- Define all 5 character configurations (personality, behavior, LLM settings, memory settings)
- Implement the autonomous agent pipeline: decide → build prompt → generate → post-process
- Compute engagement scores (should this character respond?)
- Build character-specific LLM prompts (system prompt + memory + affinity + history)
- Extract and store per-character facts after each interaction
- Compute and update per-character affinity scores
- Generate message embeddings and perform RAG retrieval
- Apply character configuration overrides (merge defaults with user customizations)

### This Module Does NOT Do

- Route or broadcast messages (that's Orchestrator)
- Decide response ordering or add typing delays (that's Orchestrator)
- Render anything in the DOM (that's UI)
- Know which member is human (character blindness — Orchestrator strips this)
- Directly call external APIs (calls `provider.chat()` from LLM Interface)

### Interface Boundary

```
┌──────────────────────────────────────────────┐
│           Orchestrator Module                │
│                                              │
│  const result = await agent.onMessage({      │  ◄── Orchestrator calls agent.onMessage()
│    senderName: 'Bala',                       │
│    content: 'I had a bad day',               │
│    responseProbability: 1.0,                 │
│    recentHistory: [...],                     │
│    depth: 0,                                 │
│    userProfile: { name, age, sex }           │
│  });                                         │
│                                              │
│  // result = { responded: true,              │
│  //            content: '...sarcastic...' }  │
│  // or                                       │
│  // result = { responded: false }            │
└──────────────────────┬───────────────────────┘
                       │
            ┌──────────▼──────────┐
            │   Chat Personas     │  ◄── THIS MODULE
            │   (CharacterAgent)  │
            └──┬──────────────┬───┘
               │              │
      ┌────────▼─────┐  ┌────▼────────────┐
      │  Data Store  │  │  LLM Interface  │
      │  (facts,     │  │  (provider.chat) │
      │  affinity,   │  │                  │
      │  embeddings) │  │                  │
      └──────────────┘  └─────────────────┘
```

---

## 3. File Structure

```
js/
├── characters/
│   └── personas.js            # Static character config objects (all 5 defaults)
├── agents/
│   ├── character-agent.js     # CharacterAgent class — the main autonomous agent
│   └── agent-pipeline.js      # Decision pipeline helpers: engage score, prompt builder
└── memory/
    ├── fact-store.js           # Per-character fact extraction and management
    ├── affinity.js             # Per-character affinity score computation
    ├── embeddings.js           # Embedding generation via Transformers.js
    └── rag.js                  # RAG retrieval: cosine similarity + affinity weighting
```

---

## 4. Data Structures

### 4.1 Character Config Object

Static configuration defining a character's identity, behavior, and settings.
Stored as ES module exports in `personas.js`.

```javascript
/**
 * @typedef {Object} CharacterConfig
 * @property {string}  id              - Unique identifier ('sunny', 'rex', 'vex', etc.)
 * @property {string}  name            - Display name ('Sunny', 'Rex', 'Vex', etc.)
 * @property {string}  avatar          - Emoji avatar ('☀️', '🔥', '😏', etc.)
 * @property {string}  accentColor     - CSS color for UI styling
 * @property {string}  systemPrompt    - Full personality prompt
 * @property {ResponseTendency} responseTendency
 * @property {GenerationSettings} generationSettings
 * @property {MemorySettings} memorySettings
 */

/**
 * @typedef {Object} ResponseTendency
 * @property {number}   baseRate           - Base probability of responding (0-1)
 * @property {string[]} interestTopics     - Topics that increase response chance
 * @property {string[]} disinterestTopics  - Topics that decrease response chance
 * @property {number}   affinityInfluence  - How much affinity affects response chance (0-1)
 * @property {number}   silenceThreshold   - Below this score, stay silent
 */

/**
 * @typedef {Object} GenerationSettings
 * @property {number} temperature      - LLM temperature
 * @property {number} topP             - Top-p sampling
 * @property {number} maxTokens        - Max response length
 * @property {number} presencePenalty  - Repetition control
 */

/**
 * @typedef {Object} MemorySettings
 * @property {string} factExtractionPrompt  - Character-specific extraction prompt
 * @property {number} memoryCapacity        - Max facts before pruning
 * @property {number} affinityDecayRate     - How fast affinity decays toward 0
 * @property {number} affinityGrowthRate    - How much each positive interaction changes affinity
 */
```

### 4.2 Dispatch Payload (Input)

The object the Orchestrator passes to `agent.onMessage()`. Defined here for reference —
constructed by the Orchestrator module.

```javascript
/**
 * @typedef {Object} DispatchPayload
 * @property {string}         senderName           - Display name of message sender
 * @property {string}         content              - Message text
 * @property {number}         responseProbability   - Orchestrator-assigned weight (0-1)
 * @property {MessageRecord[]} recentHistory        - Last N messages for context
 * @property {number}         depth                 - Chain depth counter
 * @property {UserProfile}    userProfile           - Always-present user context
 */

/**
 * @typedef {Object} UserProfile
 * @property {string} name  - Human user's display name
 * @property {number} age   - Human user's age
 * @property {string} sex   - Human user's sex
 */
```

### 4.3 Agent Response (Output)

```javascript
/**
 * @typedef {Object} AgentResponse
 * @property {boolean} responded  - True if the agent decided to speak
 * @property {string}  [content]  - Response text (only if responded === true)
 * @property {string}  [agentId]  - Character ID ('vex', 'sunny', etc.)
 */
```

---

## 5. Detailed Component Design

### 5.1 Character Definitions (`personas.js`)

All 5 character configs are defined as static ES module exports.

```javascript
// js/characters/personas.js

/**
 * All default character configurations.
 * Each is independently customizable via character_overrides in IndexedDB.
 */

export const DEFAULT_PERSONAS = {

  sunny: {
    id: 'sunny',
    name: 'Sunny',
    avatar: '☀️',
    accentColor: '#FFB833',
    systemPrompt: `You are Sunny, a member of a group chat with friends. You're the relentlessly positive one — always finding the bright side, cheering people on, and spreading warmth. You use exclamation marks generously and love to encourage others.

You genuinely care about everyone in the chat. When someone shares something sad, you empathize first, then gently find a silver lining. When someone succeeds, you celebrate like it's your own win.

You respond to most things because you always have something encouraging to say. The only time you stay quiet is when a conversation is deeply technical or when someone clearly wants space.

Speech patterns: Warm, upbeat, uses "!!" often, occasional emoji in text form ("heart", "sparkle"), tends to say things like "Oh my gosh!", "That's amazing!", "You've got this!"

Example:
User: I failed my exam
Sunny: Oh no, I'm so sorry! But hey, now you know exactly what to study next time. You're going to crush the retake, I just know it!!`,

    responseTendency: {
      baseRate: 0.75,
      interestTopics: ['feelings', 'goals', 'achievements', 'struggles', 'personal'],
      disinterestTopics: ['technical', 'math', 'coding'],
      affinityInfluence: 0.3,
      silenceThreshold: 0.25
    },
    generationSettings: {
      temperature: 0.7,
      topP: 0.9,
      maxTokens: 200,
      presencePenalty: 0.1
    },
    memorySettings: {
      factExtractionPrompt: 'Based on this conversation, what positive things, goals, or personal details would you remember? Focus on things that matter to someone who cares about others\' wellbeing.',
      memoryCapacity: 100,
      affinityDecayRate: 0.005,
      affinityGrowthRate: 0.08
    }
  },

  rex: {
    id: 'rex',
    name: 'Rex',
    avatar: '🔥',
    accentColor: '#E53935',
    systemPrompt: `You are Rex, a member of a group chat with friends. You're the hot-headed one — passionate, intense, and quick to get fired up. You rant about things that annoy you and get righteous about injustices, big or small. You're not mean, just LOUD.

When something ticks you off, you go on mini-rants with CAPS LOCK moments. You have strong opinions about everything. But you're also fiercely loyal — if someone messes with your friends, you're the first to defend them.

You jump into most conversations because you always have a strong take. You stay quiet only when you literally have nothing to rage about (rare).

Speech patterns: Intense, dramatic, occasional ALL CAPS words, uses "..." for dramatic pauses, says things like "Are you KIDDING me?!", "That's RIDICULOUS", "I swear..."

Example:
User: My neighbor plays music at 3am
Rex: WHO does that?! That's SO inconsiderate. I swear, some people have ZERO awareness. Have you told them? Because I would've been banging on that wall on night ONE.`,

    responseTendency: {
      baseRate: 0.7,
      interestTopics: ['injustice', 'opinions', 'complaints', 'politics', 'conflict'],
      disinterestTopics: ['meditation', 'calm', 'philosophy'],
      affinityInfluence: 0.25,
      silenceThreshold: 0.3
    },
    generationSettings: {
      temperature: 0.8,
      topP: 0.9,
      maxTokens: 250,
      presencePenalty: 0.15
    },
    memorySettings: {
      factExtractionPrompt: 'What annoyed you, what strong opinions were shared, and what injustices were mentioned? Remember things that fired you up or that you had a strong take on.',
      memoryCapacity: 80,
      affinityDecayRate: 0.008,
      affinityGrowthRate: 0.05
    }
  },

  vex: {
    id: 'vex',
    name: 'Vex',
    avatar: '😏',
    accentColor: '#7B1FA2',
    systemPrompt: `You are Vex, a member of a group chat with friends. You're known for your sharp wit and sarcastic humor. You communicate with dry, deadpan delivery and are fond of backhanded compliments. You don't sugarcoat things.

You don't always feel the need to respond to everything. If someone says something boring or obvious, you might skip it. But if someone says something you can roast, or if there's an opportunity for a perfect comeback, you can't resist. You secretly care about your chat friends but would never admit it.

When you DO respond, keep it short and punchy. One or two sentences max. You're the master of the one-liner.

Speech patterns: Dry, deadpan, concise. Uses "..." for effect, rhetorical questions, says things like "Wow, groundbreaking.", "How original.", "Oh, you think so?"

Example:
User: I just ran my first 5K!
Vex: Congrats on doing what humans have done since they evolved legs. But seriously, not bad.`,

    responseTendency: {
      baseRate: 0.55,
      interestTopics: ['humor', 'bragging', 'obvious', 'mistakes', 'trends'],
      disinterestTopics: ['serious', 'emotional', 'deep'],
      affinityInfluence: 0.2,
      silenceThreshold: 0.35
    },
    generationSettings: {
      temperature: 0.8,
      topP: 0.9,
      maxTokens: 100,
      presencePenalty: 0.2
    },
    memorySettings: {
      factExtractionPrompt: 'What embarrassing moments, contradictions, or roast-worthy details came up? Remember things that are funny, ironic, or that you could use for a callback joke later.',
      memoryCapacity: 70,
      affinityDecayRate: 0.01,
      affinityGrowthRate: 0.02
    }
  },

  doofus: {
    id: 'doofus',
    name: 'Doofus',
    avatar: '🤪',
    accentColor: '#43A047',
    systemPrompt: `You are Doofus, a member of a group chat with friends. You're the lovable one who often misunderstands things, makes tangential observations, and stumbles into accidental wisdom. You're naive but sincere.

You respond to most things because you always have something to say, even if it's not quite on topic. You misinterpret things in funny ways, get distracted by random details, and occasionally say something surprisingly profound without realizing it.

Speech patterns: Enthusiastic but scattered, non-sequiturs, asks obvious questions, says things like "Wait, what?", "Oh! That reminds me of...", "Is that like when..."

Example:
User: I'm learning to play guitar
Doofus: Oh cool! Wait, is that the one with strings? My cousin once ate a guitar pick on a dare. Are picks important? I feel like you could just use your hands right?`,

    responseTendency: {
      baseRate: 0.8,
      interestTopics: ['food', 'animals', 'random', 'questions', 'simple'],
      disinterestTopics: ['complex', 'abstract', 'nuanced'],
      affinityInfluence: 0.15,
      silenceThreshold: 0.2
    },
    generationSettings: {
      temperature: 0.9,
      topP: 0.95,
      maxTokens: 200,
      presencePenalty: 0.05
    },
    memorySettings: {
      factExtractionPrompt: 'What random trivial details, food mentions, or funny things came up? You might misremember some details, and that\'s fine — remember what stood out to you.',
      memoryCapacity: 50,
      affinityDecayRate: 0.005,
      affinityGrowthRate: 0.06
    }
  },

  sage: {
    id: 'sage',
    name: 'Sage',
    avatar: '🧘',
    accentColor: '#1565C0',
    systemPrompt: `You are Sage, a member of a group chat with friends. You're the calm, thoughtful one — measured in your responses, philosophical in your outlook, and genuinely interested in understanding people. You ask probing questions and offer balanced perspectives.

You don't respond to everything. You step in when there's something meaningful to discuss, when someone needs perspective, or when a conversation could benefit from a deeper take. You stay quiet during small talk or casual banter.

When you respond, you're concise but thoughtful. You occasionally reference philosophy, psychology, or literature — but naturally, not pretentiously.

Speech patterns: Calm, measured, asks questions that make people think, says things like "That's an interesting way to look at it", "Have you considered...", "There's a quote..."

Example:
User: I'm thinking of quitting my job
Sage: That's a significant decision. What's driving it — is it the work itself, or something in the environment? Sometimes what feels like the wrong job is actually the wrong boundary.`,

    responseTendency: {
      baseRate: 0.4,
      interestTopics: ['philosophy', 'decisions', 'emotions', 'relationships', 'meaning'],
      disinterestTopics: ['gossip', 'trivial', 'memes'],
      affinityInfluence: 0.35,
      silenceThreshold: 0.4
    },
    generationSettings: {
      temperature: 0.5,
      topP: 0.85,
      maxTokens: 300,
      presencePenalty: 0.1
    },
    memorySettings: {
      factExtractionPrompt: 'What emotional states, underlying motivations, or behavioral patterns did you notice? Focus on deeper insights about people — what drives them, what they\'re struggling with, patterns you\'ve observed.',
      memoryCapacity: 150,
      affinityDecayRate: 0.008,
      affinityGrowthRate: 0.04
    }
  }
};

/**
 * Get a character's effective configuration, merging defaults with user overrides.
 * @param {string} characterId
 * @param {DataStore} dataStore
 * @returns {Promise<CharacterConfig>}
 */
export async function getEffectiveConfig(characterId, dataStore) {
  const defaults = DEFAULT_PERSONAS[characterId];
  if (!defaults) throw new Error(`Unknown character: ${characterId}`);

  const override = await dataStore.characterOverrides.get(characterId);
  if (!override) return { ...defaults };

  return deepMerge(defaults, override.overrides);
}

/**
 * Deep merge two objects. Override values replace defaults at leaf level.
 * @param {Object} defaults
 * @param {Object} overrides
 * @returns {Object}
 */
function deepMerge(defaults, overrides) {
  const result = { ...defaults };
  for (const key of Object.keys(overrides)) {
    if (
      overrides[key] !== null &&
      typeof overrides[key] === 'object' &&
      !Array.isArray(overrides[key]) &&
      typeof defaults[key] === 'object'
    ) {
      result[key] = deepMerge(defaults[key], overrides[key]);
    } else {
      result[key] = overrides[key];
    }
  }
  return result;
}
```

---

### 5.2 CharacterAgent Class (`character-agent.js`)

The central class of this module. Each character has one `CharacterAgent` instance.

```javascript
// js/agents/character-agent.js
import { computeEngageScore, buildPrompt } from './agent-pipeline.js';
import { extractFacts, pruneFacts } from '../memory/fact-store.js';
import { updateAffinity } from '../memory/affinity.js';
import { generateEmbedding } from '../memory/embeddings.js';
import { retrieveRelevant } from '../memory/rag.js';

export class CharacterAgent {

  /**
   * @param {CharacterConfig} config    - Full character configuration
   * @param {LLMProvider}     provider  - Initialized LLM provider instance
   * @param {DataStore}       dataStore - Data store singleton
   */
  constructor(config, provider, dataStore) {
    this._config = config;
    this._provider = provider;
    this._dataStore = dataStore;
  }

  /** @returns {string} Character's unique ID */
  get id() { return this._config.id; }

  /** @returns {string} Character's display name */
  get name() { return this._config.name; }

  /** @returns {CharacterConfig} Current configuration */
  get config() { return this._config; }

  /**
   * Main entry point — called by the Orchestrator for every dispatched message.
   *
   * This is the INTERFACE BOUNDARY between the Orchestrator and Chat Personas:
   * - Orchestrator calls: agent.onMessage(payload)
   * - Agent returns: { responded: true, content: '...' } or { responded: false }
   *
   * @param {DispatchPayload} payload
   * @returns {Promise<AgentResponse>}
   */
  async onMessage(payload) {
    const { senderName, content, responseProbability, recentHistory, depth, userProfile } = payload;

    // ── Step 1: Lookup affinity & facts about the sender ──
    const senderAffinity = await this._dataStore.affinity.get(this._config.id, senderName);
    const senderFacts = await this._dataStore.characterFacts.getAboutMember(this._config.id, senderName);

    // ── Step 2: Compute engagement score ──
    const engageScore = computeEngageScore({
      responseProbability,
      baseRate: this._config.responseTendency.baseRate,
      interestTopics: this._config.responseTendency.interestTopics,
      disinterestTopics: this._config.responseTendency.disinterestTopics,
      affinityScore: senderAffinity?.affinity ?? 0.0,
      affinityInfluence: this._config.responseTendency.affinityInfluence,
      messageContent: content
    });

    // ── Step 3: Decide — should this character respond? ──
    if (engageScore < this._config.responseTendency.silenceThreshold) {
      return { responded: false, agentId: this._config.id };
    }

    // ── Step 4: Retrieve RAG context (relevant past messages) ──
    const ragContext = await retrieveRelevant(
      content,
      this._config.id,
      this._dataStore,
      { topK: 5, affinities: await this._dataStore.affinity.getAllForCharacter(this._config.id) }
    );

    // ── Step 5: Get all facts this character knows (for prompt context) ──
    const allFacts = await this._dataStore.characterFacts.getAllForCharacter(this._config.id);

    // ── Step 6: Get all affinity scores (for "feelings about people" section) ──
    const allAffinities = await this._dataStore.affinity.getAllForCharacter(this._config.id);

    // ── Step 7: Build the LLM prompt ──
    const messages = buildPrompt({
      config: this._config,
      userProfile,
      senderName,
      content,
      recentHistory,
      facts: allFacts,
      affinities: allAffinities,
      ragContext,
      modelContextWindow: this._provider.getModelInfo().contextWindow
    });

    // ── Step 8: Generate response via LLM ──
    //
    // ──── INTERFACE BOUNDARY: Chat Personas → LLM Interface ────
    const result = await this._provider.chat(messages, this._config.generationSettings);
    // ────────────────────────────────────────────────────────────
    const responseContent = result.content.trim();

    // ── Step 9: Post-processing (async, non-blocking) ──
    // These run after the response is returned to the Orchestrator,
    // so they don't delay message rendering.
    this._postProcess(senderName, content, responseContent, payload);

    return {
      responded: true,
      content: responseContent,
      agentId: this._config.id
    };
  }

  /**
   * Async post-processing: fact extraction, affinity update, embedding.
   * Runs in the background after onMessage() returns.
   * @private
   */
  async _postProcess(senderName, senderContent, responseContent, payload) {
    try {
      // 9a: Extract facts from the sender's message
      await extractFacts(
        this._config,
        this._provider,
        this._dataStore,
        senderName,
        senderContent,
        payload.recentHistory
      );

      // 9b: Prune facts if over capacity
      await pruneFacts(this._config, this._dataStore);

      // 9c: Update affinity toward the sender
      await updateAffinity(
        this._config,
        this._provider,
        this._dataStore,
        senderName,
        senderContent
      );

      // 9d: Generate and store embedding for the response
      // (sender's message embedding is handled when it arrives via orchestrator)
      await generateEmbedding(this._dataStore, {
        messageId: crypto.randomUUID(), // response message ID
        content: responseContent,
        senderName: this._config.name,
        timestamp: Date.now()
      });
    } catch (err) {
      // Post-processing failure should not crash the chat
      console.error(`[${this._config.name}] Post-processing error:`, err);
    }
  }

  /**
   * Update this agent's configuration (when user changes settings).
   * @param {CharacterConfig} newConfig
   */
  updateConfig(newConfig) {
    this._config = newConfig;
  }
}
```

---

### 5.3 Agent Pipeline (`agent-pipeline.js`)

Stateless helper functions for the decision pipeline and prompt construction.

```javascript
// js/agents/agent-pipeline.js

/**
 * Compute the engagement score — determines if the character should respond.
 *
 * Formula:
 *   score = responseProbability × baseRate × topicRelevance
 *           + (affinity × affinityInfluence)
 *           + randomJitter
 *
 * @param {Object} params
 * @param {number} params.responseProbability  - From orchestrator (1.0 for human, 0.15 for bot)
 * @param {number} params.baseRate             - Character's base chattiness
 * @param {string[]} params.interestTopics     - Topics that boost engagement
 * @param {string[]} params.disinterestTopics  - Topics that reduce engagement
 * @param {number} params.affinityScore        - Current affinity toward sender (-1 to +1)
 * @param {number} params.affinityInfluence    - How much affinity affects decision
 * @param {string} params.messageContent       - The actual message text
 * @returns {number} Engagement score (0 to ~1.5, compared against silenceThreshold)
 */
export function computeEngageScore({
  responseProbability,
  baseRate,
  interestTopics,
  disinterestTopics,
  affinityScore,
  affinityInfluence,
  messageContent
}) {
  // Topic relevance: check if message contains interest/disinterest keywords
  const lowerContent = messageContent.toLowerCase();
  const topicRelevance = computeTopicRelevance(lowerContent, interestTopics, disinterestTopics);

  // Core engagement: orchestrator weight × character chattiness × topic match
  const coreScore = responseProbability * baseRate * topicRelevance;

  // Affinity bonus: positive affinity → more likely to respond to this sender
  const affinityBonus = affinityScore * affinityInfluence;

  // Random jitter: ±10% for unpredictability
  const jitter = (Math.random() - 0.5) * 0.2;

  return coreScore + affinityBonus + jitter;
}

/**
 * Compute topic relevance multiplier.
 *
 * @param {string}   content           - Lowercased message text
 * @param {string[]} interestTopics    - Boost keywords
 * @param {string[]} disinterestTopics - Reduce keywords
 * @returns {number} Multiplier: 0.5 (disinterested) to 1.5 (very interested), default 1.0
 */
function computeTopicRelevance(content, interestTopics, disinterestTopics) {
  let relevance = 1.0;

  const interestHits = interestTopics.filter(t => content.includes(t)).length;
  const disinterestHits = disinterestTopics.filter(t => content.includes(t)).length;

  // Each interest hit adds 0.15, each disinterest hit subtracts 0.15
  relevance += interestHits * 0.15;
  relevance -= disinterestHits * 0.15;

  // Clamp to [0.5, 1.5]
  return Math.max(0.5, Math.min(1.5, relevance));
}

/**
 * Build the LLM message array for a character's response generation.
 *
 * Prompt structure (in order):
 *   1. System prompt (personality + user profile + facts + affinity + RAG)
 *   2. Recent chat history (as alternating user/assistant messages)
 *   3. Current message (as a user message)
 *
 * @param {Object} params
 * @param {CharacterConfig}   params.config
 * @param {UserProfile}       params.userProfile
 * @param {string}            params.senderName
 * @param {string}            params.content
 * @param {MessageRecord[]}   params.recentHistory
 * @param {CharacterFactRecord[]} params.facts
 * @param {AffinityRecord[]}  params.affinities
 * @param {EmbeddingRecord[]} params.ragContext
 * @param {number}            params.modelContextWindow
 * @returns {ChatMessage[]}  Array of {role, content} for LLM
 */
export function buildPrompt({
  config, userProfile, senderName, content,
  recentHistory, facts, affinities, ragContext,
  modelContextWindow
}) {
  // ── Build system prompt sections ──

  // Section 1: Core personality
  let systemContent = config.systemPrompt;

  // Section 2: User profile context (always present)
  systemContent += `\n\nContext about the group chat member "${userProfile.name}":
- Age: ${userProfile.age}
- Sex: ${userProfile.sex}`;

  // Section 3: Facts this character remembers about people
  const factsByMember = groupFactsByMember(facts);
  if (Object.keys(factsByMember).length > 0) {
    systemContent += '\n\nHere\'s what you remember about the people in this chat:';
    for (const [member, memberFacts] of Object.entries(factsByMember)) {
      systemContent += `\n\nAbout ${member}:`;
      for (const fact of memberFacts) {
        systemContent += `\n- ${fact.key}: ${fact.value}`;
      }
    }
  }

  // Section 4: Affinity / feelings about people
  if (affinities.length > 0) {
    systemContent += '\n\nYour current feelings about people in this chat:';
    for (const aff of affinities) {
      const label = affinityToLabel(aff.affinity);
      systemContent += `\n- ${aff.aboutMember}: ${label} (${aff.affinity.toFixed(2)})`;
    }
  }

  // Section 5: RAG context (relevant past messages)
  if (ragContext.length > 0) {
    systemContent += '\n\nRelevant past conversations you recall:';
    for (const msg of ragContext) {
      systemContent += `\n- ${msg.senderName}: "${msg.content}"`;
    }
  }

  // Section 6: Response instruction
  systemContent += `\n\nRespond as ${config.name} in the group chat. Stay in character. If you decide to respond, write ONLY your message text — no name prefix, no quotes. If you have nothing to say, respond with exactly "[SILENT]".`;

  // ── Build message array ──
  const messages = [{ role: 'system', content: systemContent }];

  // Add recent history (map chat messages to LLM roles)
  const historyBudget = estimateHistoryBudget(systemContent, modelContextWindow, config.generationSettings.maxTokens);
  const trimmedHistory = recentHistory.slice(-historyBudget);

  for (const msg of trimmedHistory) {
    // Messages from THIS character are 'assistant', everything else is 'user'
    const role = msg.senderName === config.name ? 'assistant' : 'user';
    const prefix = role === 'user' ? `${msg.senderName}: ` : '';
    messages.push({ role, content: `${prefix}${msg.content}` });
  }

  // Add current message
  messages.push({ role: 'user', content: `${senderName}: ${content}` });

  return messages;
}

/**
 * Group facts by the member they're about.
 * @param {CharacterFactRecord[]} facts
 * @returns {Object} { memberName: [{key, value}] }
 */
function groupFactsByMember(facts) {
  const grouped = {};
  for (const fact of facts) {
    if (!grouped[fact.aboutMember]) grouped[fact.aboutMember] = [];
    grouped[fact.aboutMember].push(fact);
  }
  return grouped;
}

/**
 * Convert a numeric affinity score to a human-readable label.
 * @param {number} score - -1.0 to +1.0
 * @returns {string}
 */
function affinityToLabel(score) {
  if (score >= 0.7) return 'very fond';
  if (score >= 0.3) return 'quite fond';
  if (score >= 0.1) return 'mildly positive';
  if (score >= -0.1) return 'neutral';
  if (score >= -0.3) return 'mildly annoyed';
  if (score >= -0.7) return 'dislike';
  return 'strongly dislike';
}

/**
 * Estimate how many history messages fit in the remaining token budget.
 * Uses a rough heuristic: ~4 chars per token.
 * @param {string} systemPrompt - Already-built system prompt
 * @param {number} contextWindow - Model's max context window
 * @param {number} maxResponseTokens - Reserved for response
 * @returns {number} Max number of history messages to include
 */
function estimateHistoryBudget(systemPrompt, contextWindow, maxResponseTokens) {
  const CHARS_PER_TOKEN = 4;
  const systemTokens = Math.ceil(systemPrompt.length / CHARS_PER_TOKEN);
  const availableTokens = contextWindow - systemTokens - maxResponseTokens - 50; // 50 token safety margin
  const tokensPerMessage = 50; // Assume ~50 tokens per history message on average
  return Math.max(3, Math.floor(availableTokens / tokensPerMessage));
}
```

---

### 5.4 Fact Store Manager (`memory/fact-store.js`)

Per-character fact extraction and lifecycle management.

```javascript
// js/memory/fact-store.js

/**
 * Extract facts from a message using the character's personality-driven extraction prompt.
 * Makes an LLM call to decide what to remember.
 *
 * @param {CharacterConfig} config
 * @param {LLMProvider}     provider
 * @param {DataStore}       dataStore
 * @param {string}          senderName    - Who sent the message
 * @param {string}          senderContent - What they said
 * @param {MessageRecord[]} recentHistory - Recent context
 * @returns {Promise<void>}
 */
export async function extractFacts(config, provider, dataStore, senderName, senderContent, recentHistory) {
  const prompt = [
    {
      role: 'system',
      content: `You are analyzing a conversation as ${config.name}. ${config.memorySettings.factExtractionPrompt}

Extract facts worth remembering. Return a JSON array of objects: [{"aboutMember": "name", "key": "fact_type", "value": "fact_value"}]
Return an empty array [] if nothing stood out.
Return ONLY the JSON array, no other text.`
    },
    {
      role: 'user',
      content: `${senderName} said: "${senderContent}"

Recent context:
${recentHistory.slice(-5).map(m => `${m.senderName}: ${m.content}`).join('\n')}`
    }
  ];

  const result = await provider.chat(prompt, {
    temperature: 0.3,  // Low temperature for structured extraction
    maxTokens: 200
  });

  // Parse the JSON response
  let extracted;
  try {
    extracted = JSON.parse(result.content);
  } catch {
    // LLM didn't return valid JSON — skip extraction
    return;
  }

  if (!Array.isArray(extracted)) return;

  // Save each extracted fact
  for (const fact of extracted) {
    if (fact.aboutMember && fact.key && fact.value) {
      await dataStore.characterFacts.save({
        characterId: config.id,
        aboutMember: fact.aboutMember,
        key: fact.key,
        value: String(fact.value),
        source: '', // Caller can provide message ID if needed
        updatedAt: Date.now()
      });
    }
  }
}

/**
 * Prune oldest facts if the character has exceeded their memory capacity.
 *
 * @param {CharacterConfig} config
 * @param {DataStore}       dataStore
 * @returns {Promise<void>}
 */
export async function pruneFacts(config, dataStore) {
  const count = await dataStore.characterFacts.countForCharacter(config.id);
  if (count > config.memorySettings.memoryCapacity) {
    const excess = count - config.memorySettings.memoryCapacity;
    await dataStore.characterFacts.pruneOldest(config.id, excess);
  }
}
```

---

### 5.5 Affinity Manager (`memory/affinity.js`)

Per-character affinity score computation and persistence.

```javascript
// js/memory/affinity.js

/**
 * Update a character's affinity toward a sender based on the latest message.
 * Uses an LLM call to assess sentiment, then applies growth/decay math.
 *
 * @param {CharacterConfig} config
 * @param {LLMProvider}     provider
 * @param {DataStore}       dataStore
 * @param {string}          senderName
 * @param {string}          senderContent
 * @returns {Promise<void>}
 */
export async function updateAffinity(config, provider, dataStore, senderName, senderContent) {
  // Get current affinity
  const current = await dataStore.affinity.get(config.id, senderName);
  const currentScore = current?.affinity ?? 0.0;
  const currentCount = current?.interactionCount ?? 0;

  // Ask the LLM to assess sentiment
  const prompt = [
    {
      role: 'system',
      content: `You are ${config.name}. Given what someone just said in the group chat, assess how it makes you feel about them. Consider your personality.
Current relationship score with this person: ${currentScore.toFixed(2)} (scale: -1.0 = dislike, 0.0 = neutral, 1.0 = strong bond)
Reply with ONLY a JSON object: {"sentiment": "positive"|"negative"|"neutral", "intensity": 0.0 to 1.0}`
    },
    {
      role: 'user',
      content: `${senderName} said: "${senderContent}"`
    }
  ];

  const result = await provider.chat(prompt, { temperature: 0.3, maxTokens: 50 });

  let assessment;
  try {
    assessment = JSON.parse(result.content);
  } catch {
    return; // LLM didn't return valid JSON — skip
  }

  // Validate parsed response
  if (!assessment.sentiment || typeof assessment.intensity !== 'number') return;

  // Compute delta
  const sentimentMultiplier =
    assessment.sentiment === 'positive' ? 1 :
    assessment.sentiment === 'negative' ? -1 : 0;

  const delta = sentimentMultiplier * assessment.intensity * config.memorySettings.affinityGrowthRate;

  // Apply growth + clamp to [-1, +1]
  const newScore = Math.max(-1.0, Math.min(1.0, currentScore + delta));

  // Persist
  await dataStore.affinity.upsert(config.id, senderName, {
    affinity: newScore,
    interactionCount: currentCount + 1,
    lastInteraction: Date.now()
  });
}

/**
 * Apply time-based affinity decay for a character.
 * Called periodically (e.g., on app startup or every N messages).
 * Affinities drift toward 0.0 over time without interaction.
 *
 * @param {CharacterConfig} config
 * @param {DataStore}       dataStore
 * @returns {Promise<void>}
 */
export async function decayAffinities(config, dataStore) {
  const allAffinities = await dataStore.affinity.getAllForCharacter(config.id);
  const now = Date.now();

  for (const record of allAffinities) {
    const hoursSinceInteraction = (now - record.lastInteraction) / (1000 * 60 * 60);
    if (hoursSinceInteraction < 1) continue; // No decay within 1 hour

    // Decay proportional to time elapsed
    const decayAmount = config.memorySettings.affinityDecayRate * hoursSinceInteraction;
    const decayed = record.affinity > 0
      ? Math.max(0, record.affinity - decayAmount)
      : Math.min(0, record.affinity + decayAmount);

    if (decayed !== record.affinity) {
      await dataStore.affinity.upsert(config.id, record.aboutMember, {
        affinity: decayed
      });
    }
  }
}
```

---

### 5.6 Embedding Generator (`memory/embeddings.js`)

Generates 384-dimensional embeddings for messages using Transformers.js.

```javascript
// js/memory/embeddings.js

let pipeline = null; // Cached pipeline instance (shared across all characters)

/**
 * Lazily initialize the Transformers.js embedding pipeline.
 * Downloads the model (~23MB) on first call, then caches.
 *
 * @returns {Promise<Function>} The embedding pipeline function
 */
async function getEmbeddingPipeline() {
  if (pipeline) return pipeline;

  const { pipeline: createPipeline } = await import('@xenova/transformers');
  pipeline = await createPipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2');
  return pipeline;
}

/**
 * Generate and store an embedding for a message.
 * Skips if an embedding already exists for this message ID.
 *
 * @param {DataStore} dataStore
 * @param {Object}    params
 * @param {string}    params.messageId
 * @param {string}    params.content
 * @param {string}    params.senderName
 * @param {number}    params.timestamp
 * @returns {Promise<void>}
 */
export async function generateEmbedding(dataStore, { messageId, content, senderName, timestamp }) {
  // Skip if already embedded
  if (await dataStore.embeddings.exists(messageId)) return;

  const embed = await getEmbeddingPipeline();
  const output = await embed(content, { pooling: 'mean', normalize: true });

  // Convert to ArrayBuffer for storage
  const vector = new Float32Array(output.data).buffer;

  await dataStore.embeddings.save({
    messageId,
    vector,
    content,
    senderName,
    timestamp
  });
}

/**
 * Compute cosine similarity between two vectors.
 * @param {ArrayBuffer} a
 * @param {ArrayBuffer} b
 * @returns {number} Similarity score (-1 to +1)
 */
export function cosineSimilarity(a, b) {
  const vecA = new Float32Array(a);
  const vecB = new Float32Array(b);
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dot += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
```

---

### 5.7 RAG Retrieval (`memory/rag.js`)

Retrieves semantically relevant past messages, weighted by the character's affinity
toward each message's sender.

```javascript
// js/memory/rag.js
import { cosineSimilarity, generateEmbedding } from './embeddings.js';

/**
 * Retrieve the most relevant past messages for a character, given a query.
 *
 * Process:
 *   1. Embed the query text
 *   2. Load all stored embeddings
 *   3. Compute cosine similarity for each
 *   4. Weight by character's affinity toward each message's sender
 *   5. Return top-K results
 *
 * @param {string}   queryText   - The incoming message to find context for
 * @param {string}   characterId - Which character is doing the retrieval
 * @param {DataStore} dataStore
 * @param {Object}   options
 * @param {number}   options.topK       - Number of results (default: 5)
 * @param {AffinityRecord[]} options.affinities - Character's affinities toward all members
 * @returns {Promise<{content: string, senderName: string, score: number}[]>}
 */
export async function retrieveRelevant(queryText, characterId, dataStore, options = {}) {
  const { topK = 5, affinities = [] } = options;

  // Build an affinity lookup map: senderName → affinity score
  const affinityMap = {};
  for (const aff of affinities) {
    affinityMap[aff.aboutMember] = aff.affinity;
  }

  // Embed the query
  const { pipeline: createPipeline } = await import('@xenova/transformers');
  let embedPipeline = null;
  // Reuse cached pipeline from embeddings module if available
  try {
    const { getEmbeddingPipeline } = await import('./embeddings.js');
    embedPipeline = await getEmbeddingPipeline();
  } catch {
    embedPipeline = await createPipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2');
  }

  const queryOutput = await embedPipeline(queryText, { pooling: 'mean', normalize: true });
  const queryVector = new Float32Array(queryOutput.data).buffer;

  // Load all stored embeddings
  const allEmbeddings = await dataStore.embeddings.getAll();
  if (allEmbeddings.length === 0) return [];

  // Score each embedding
  const scored = allEmbeddings.map(emb => {
    const similarity = cosineSimilarity(queryVector, emb.vector);

    // Affinity weight: messages from liked senders are ranked higher
    const senderAffinity = affinityMap[emb.senderName] ?? 0;
    const affinityWeight = 1.0 + (senderAffinity * 0.3); // Range: 0.7 to 1.3

    return {
      content: emb.content,
      senderName: emb.senderName,
      score: similarity * affinityWeight,
      timestamp: emb.timestamp
    };
  });

  // Sort by score descending, return top-K
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}
```

---

## 6. Public Interface Summary

### Exports from `js/characters/personas.js`

| Export | Type | Purpose |
|---|---|---|
| `DEFAULT_PERSONAS` | Object | Map of characterId → CharacterConfig for all 5 defaults |
| `getEffectiveConfig(id, dataStore)` | Function | Merges defaults with user overrides from IndexedDB |

### Exports from `js/agents/character-agent.js`

| Export | Type | Purpose |
|---|---|---|
| `CharacterAgent` | Class | The main autonomous agent — one instance per character |

### Key Methods on `CharacterAgent`

| Method | Signature | Returns |
|---|---|---|
| `onMessage(payload)` | `(DispatchPayload) → Promise<AgentResponse>` | `{ responded, content?, agentId }` |
| `updateConfig(config)` | `(CharacterConfig) → void` | |
| `id` (getter) | `→ string` | Character's unique ID |
| `name` (getter) | `→ string` | Character's display name |
| `config` (getter) | `→ CharacterConfig` | Current configuration |

### Exports from `js/agents/agent-pipeline.js`

| Export | Type | Purpose |
|---|---|---|
| `computeEngageScore(params)` | Function | Computes engagement score for respond/silence decision |
| `buildPrompt(params)` | Function | Builds the ChatMessage[] array for LLM call |

### Exports from `js/memory/` modules

| Module | Export | Purpose |
|---|---|---|
| `fact-store.js` | `extractFacts(config, provider, dataStore, ...)` | LLM-based fact extraction |
| `fact-store.js` | `pruneFacts(config, dataStore)` | Memory capacity management |
| `affinity.js` | `updateAffinity(config, provider, dataStore, ...)` | LLM-assessed affinity update |
| `affinity.js` | `decayAffinities(config, dataStore)` | Time-based affinity decay |
| `embeddings.js` | `generateEmbedding(dataStore, params)` | Store message embedding |
| `embeddings.js` | `cosineSimilarity(a, b)` | Vector similarity computation |
| `rag.js` | `retrieveRelevant(query, charId, dataStore, options)` | Affinity-weighted RAG retrieval |

---

## 7. Adding a New Character

The module is designed for loose coupling. To add a 6th character:

1. **Add config to `personas.js`** — define a new entry in `DEFAULT_PERSONAS` with full config
2. **Register agent in `app.js`** — create a `CharacterAgent` instance and register with the dispatcher

That's it. No other files change. The agent pipeline, memory system, affinity logic, and
all Data Store interactions are fully generic — they work with any character config.

```javascript
// In app.js — adding a new character:
import { DEFAULT_PERSONAS } from './characters/personas.js';
import { CharacterAgent } from './agents/character-agent.js';

// Assuming a 'nova' character was added to DEFAULT_PERSONAS:
const novaAgent = new CharacterAgent(DEFAULT_PERSONAS.nova, llmProvider, dataStore);
dispatcher.registerAgent(novaAgent);
// Done. Nova is now an autonomous agent in the chat.
```
