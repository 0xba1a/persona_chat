# Persona Chat — High-Level Design Document

> **Version**: 1.1
> **Date**: March 22, 2026
> **Status**: Approved for implementation

---

## Table of Contents

1. [Executive Summary](#1-executive-summary)
2. [Goals & Non-Goals](#2-goals--non-goals)
3. [Architecture Overview](#3-architecture-overview)
4. [Characters (Pre-built Personas)](#4-characters-pre-built-personas)
5. [LLM Adapter Layer](#5-llm-adapter-layer)
6. [Orchestrator (Turn Manager)](#6-orchestrator-turn-manager)
7. [Memory System](#7-memory-system)
8. [Data Storage](#8-data-storage)
9. [UI Design](#9-ui-design)
10. [Project Structure](#10-project-structure)
11. [Key Technical Decisions](#11-key-technical-decisions)
12. [Security Considerations](#12-security-considerations)
13. [Deployment Strategy](#13-deployment-strategy)
14. [Phased Implementation Roadmap](#14-phased-implementation-roadmap)
15. [Dependencies & Libraries](#15-dependencies--libraries)
16. [Open Questions & Future Considerations](#16-open-questions--future-considerations)

---

## 1. Executive Summary

**Persona Chat** is a fully offline, single-page group chat application where one human user
converses with multiple AI personality characters — inspired by the movie *Inside Out*. Each
character is an **autonomous, independent agent** with its own personality, private memory,
and evolving opinions about other chat members. Characters don't know who is human and who is
AI — they simply perceive everyone as fellow members of a group chat.

The app runs entirely in the user's browser with zero server dependencies. All chat histories,
per-character memories, affinity scores, and settings are stored locally in IndexedDB.

**Key characteristics:**

- **Autonomous agents** — each character independently decides whether to respond, what to remember, and how to feel about other members
- **No human/bot distinction** — characters are unaware of who is human; only the orchestrator knows
- **Evolving relationships** — characters develop likability/affinity toward specific members over time based on interactions
- **Per-character memory** — each character maintains its own private fact store and conversation recall
- **Fully offline** — no backend server, no telemetry, no data leaves the device
- **Dual LLM support** — free in-browser LLMs (WebGPU/WASM) or user-provided API keys (OpenAI/Anthropic)
- **Independently customizable** — each bot character's personality, behavior, and settings can be tuned individually
- **Zero build step** — Vanilla JS with ES modules, deployable as static files to GitHub Pages

---

## 2. Goals & Non-Goals

### Goals

- Provide an entertaining, personality-rich group chat experience with AI characters
- Each character operates as an **autonomous agent** — independently decides whether to respond, what to remember, and how it feels about other members
- Characters must be **unaware** of who is human and who is AI — they see all members as peers
- Characters develop **likability/affinity** toward specific chat members over time, based on interactions
- Each character has **private memory** — its own facts, impressions, and opinions separate from other characters
- Each bot character is **independently customizable** by the app owner
- Work completely offline when using in-browser LLMs
- Store all data exclusively in the browser (privacy-first)
- Support both free (in-browser) and paid (API key) LLM backends
- Characters should interact with each other naturally, not just respond to the human
- Deploy as a static site on GitHub Pages with no server component
- Mobile-responsive UI suitable for future PWA conversion

### Non-Goals

- No user-created custom characters (pre-built only for v1)
- No multi-user / multiplayer support — single human user only
- No server-side processing or cloud storage
- No real-time collaboration or sharing features
- No voice/audio input or output (text-only)
- PWA conversion is deferred to a later phase

---

## 3. Architecture Overview

The application is organized into five distinct layers. The key architectural principle is that
**each character is an autonomous agent** with its own memory and decision-making. The orchestrator
is a thin dispatcher — it does not decide who speaks, it simply broadcasts every message to every
character agent and lets each one independently decide whether to respond.

```
┌─────────────────────────────────────────────────────────┐
│                       UI Layer                          │
│             (Vanilla JS + HTML + CSS)                   │
│       Chat view · Settings panel · Character config     │
├─────────────────────────────────────────────────────────┤
│              Orchestrator (Dispatcher)                  │
│    Broadcasts messages · Manages response probability   │
│    Sequences responses · Only layer aware of human ID   │
├─────────────────────────────────────────────────────────┤
│                  Character Agents (×5)                  │
│  ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌─────┐ ┌──────┐   │
│  │  Sunny  │ │   Rex   │ │   Vex   │ │Doofus│ │ Sage│   │
│  │─────────│ │─────────│ │─────────│ │─────│ │──────│   │
│  │ Memory  │ │ Memory  │ │ Memory  │ │Mem. │ │ Mem. │   │
│  │ Affinity│ │ Affinity│ │ Affinity│ │Aff. │ │ Aff. │   │
│  │ Decide  │ │ Decide  │ │ Decide  │ │Dec. │ │ Dec. │   │
│  └─────────┘ └─────────┘ └─────────┘ └─────┘ └──────┘   │
├─────────────────────────────────────────────────────────┤
│                    LLM Adapter                          │
│    WebLLM (WebGPU) · Wllama (WASM) · External API       │
├─────────────────────────────────────────────────────────┤
│                 IndexedDB (Dexie.js)                    │
│  Messages · Per-character Facts · Affinity Scores ·     │
│  Per-character Embeddings · Settings                    │
└─────────────────────────────────────────────────────────┘
```

### Layer Responsibilities

| Layer | Responsibility |
|---|---|
| **UI Layer** | Renders chat messages, handles user input, manages settings panel and per-character customization UI |
| **Orchestrator (Dispatcher)** | Broadcasts every message to all character agents; sets response probability (high for human messages, low for bot messages); sequences responses to avoid collisions; **only layer that knows which member is human** |
| **Character Agents** | Each is an autonomous unit: receives a message + sender name (not human/bot label), consults its own private memory and affinity scores, decides whether to respond, generates response via LLM, updates its own memory and affinity afterward |
| **LLM Adapter** | Abstracts away LLM backend differences behind a unified interface; shared by all character agents |
| **Data Storage** | Persists all state per-character: private fact stores, affinity scores, embeddings, plus shared messages and settings |

### Data Flow

```
Any message arrives (from human OR from a bot character)
       │
       ▼
   ┌────────────┐
   │  UI Layer  │  ─── renders message bubble
   └─────┬──────┘
         │
         ▼
   ┌───────────────────┐
   │   Orchestrator     │  ─── determines response probability based on sender
   │   (Dispatcher)     │      (high if human, low if bot — characters don't know this)
   └─────┬─────────────┘
         │
         │  Broadcasts to ALL character agents with:
         │    • message content
         │    • sender display name (NOT human/bot flag)
         │    • response probability weight
         │
         ├──► Sunny Agent ──► private memory + affinity lookup
         │                     └──► LLM: "respond or stay silent?" + generate
         │                           └──► updates own memory & affinity
         │
         ├──► Rex Agent ───► (same autonomous flow)
         ├──► Vex Agent ───► (same autonomous flow)
         ├──► Doofus Agent ► (same autonomous flow)
         └──► Sage Agent ──► (same autonomous flow)
                   │
                   ▼
         Responses queued → sequenced with typing delays → rendered
         Each response is itself broadcast back through the orchestrator
         (with LOW response probability, to limit bot-to-bot chatter)
```

### Key Architectural Principle: Character Blindness

Characters are **deliberately kept unaware** of who is a human and who is a bot:

- The orchestrator strips all human/bot metadata before dispatching to agents
- Characters see messages as: `{ sender: "Bala", content: "..." }` or `{ sender: "Rex", content: "..." }`
- The orchestrator controls engagement levels via **response probability weights**, not by telling characters who to prioritize
- This creates authentic interactions — characters treat all members as peers and develop genuine (simulated) relationships

---

## 4. Characters (Autonomous Agent Personas)

Each character is an **autonomous agent** — an independent entity with its own personality,
private memory, relationship affinities, and decision-making. Characters do not know who is
human and who is AI. They perceive all chat members (including the human user) as peers in a
group chat.

The app ships with five pre-built characters. Each is **independently customizable** by the
app owner (personality, behavior parameters, response tendencies).

### Character Roster

| Character | Personality | Communication Style | Emotional Range |
|---|---|---|---|
| **Sunny** ☀️ | Relentlessly positive and supportive | Encouraging, warm, uses exclamation marks, finds silver linings | Joy, excitement, hope, empathy |
| **Rex** 🔥 | Hot-headed ranter | Intense, dramatic, gets fired up about injustices and annoyances, CAPS LOCK moments | Anger, frustration, passion, righteous indignation |
| **Vex** 😏 | Sarcastic wit | Dry humor, eye-rolls, deadpan delivery, backhanded compliments | Amusement, cynicism, irony, subtle affection |
| **Doofus** 🤪 | Lovable idiot | Misunderstands things, tangential observations, naive sincerity, non-sequiturs | Confusion, innocent wonder, accidental wisdom |
| **Sage** 🧘 | Calm, thoughtful advisor | Measured responses, philosophical references, asks probing questions, balanced perspective | Serenity, wisdom, contemplation, gentle concern |

### Character Agent Configuration

Each character is defined as a configuration object. Unlike the previous design, this
configuration now includes autonomous decision-making parameters and customizable behavior:

```javascript
{
  // === Identity ===
  id: 'sunny',                          // Unique identifier
  name: 'Sunny',                        // Display name
  avatar: '☀️',                         // Emoji avatar (or SVG path)
  accentColor: '#FFB833',               // UI accent color for message bubbles

  // === Personality (core — defines who the character IS) ===
  systemPrompt: '...',                  // Full personality prompt (see below)

  // === Response Behavior (customizable per-character) ===
  responseTendency: {
    baseRate: 0.7,                      // Base probability of responding (0-1)
    interestTopics: ['encouragement', 'goals', 'feelings'],  // Topics that increase response chance
    disinterestTopics: ['technical', 'math'],                 // Topics that decrease response chance
    affinityInfluence: 0.3,             // How much affinity toward sender affects response chance (0-1)
    silenceThreshold: 0.3,              // Below this computed probability, stay silent
  },

  // === LLM Generation Settings (customizable per-character) ===
  generationSettings: {
    temperature: 0.7,                   // LLM temperature
    topP: 0.9,                          // Top-p sampling
    maxTokens: 300,                     // Max response length
    presencePenalty: 0.1,               // Repetition control
  },

  // === Memory Behavior (customizable per-character) ===
  memorySettings: {
    factExtractionPrompt: '...',        // Character-specific prompt for deciding what to remember
    memoryCapacity: 100,                // Max facts this character stores before pruning
    affinityDecayRate: 0.01,            // How fast affinity drifts toward neutral without interaction
    affinityGrowthRate: 0.05,           // How much a positive interaction increases affinity
  }
}
```

### System Prompt Design

Each character's `systemPrompt` is written as if they are a person in a group chat. It
**must not** contain any reference to being an AI, being a bot, or knowing that other
members are bots:

1. **Identity statement** — who they are, their core personality trait, their background
2. **Speech patterns** — vocabulary tendencies, sentence structure, verbal tics
3. **Behavioral rules** — how they react to different situations, what makes them engage or disengage
4. **Relationship style** — how they naturally form opinions about people (judgmental, accepting, cautious, etc.)
5. **Response decision guidance** — instructions for when to speak up vs. stay silent (framed as natural personality, not as a system rule)
6. **Few-shot examples** — 2-3 example exchanges demonstrating their voice

**Example system prompt excerpt (Vex):**
```
You are Vex, a member of a group chat with friends. You're known for your sharp
wit and sarcastic humor. You communicate with dry, deadpan delivery and are
fond of backhanded compliments. You don't sugarcoat things.

You don't always feel the need to respond to everything. If someone says
something boring or obvious, you might skip it. But if someone says something
you can roast, or if there's an opportunity for a perfect comeback, you can't
resist. You secretly care about your chat friends but would never admit it.

When you DO respond, keep it short and punchy. One or two sentences max.
```

### Independent Customizability

Each character's configuration is independently tunable:

| Customizable Parameter | What It Controls | Example |
|---|---|---|
| `systemPrompt` | Core personality and voice | Make Doofus slightly smarter, or Rex less angry |
| `responseTendency.baseRate` | How chatty the character is | Sage at 0.4 (reserved), Doofus at 0.8 (always jumping in) |
| `responseTendency.interestTopics` | What topics draw them in | Rex responds more to politics, Sunny to personal struggles |
| `responseTendency.silenceThreshold` | How easily they stay silent | Higher = more selective, lower = responds to almost everything |
| `generationSettings.temperature` | Creativity/randomness of responses | Doofus at 0.9 (chaotic), Sage at 0.5 (measured) |
| `generationSettings.maxTokens` | Response length tendency | Vex at 100 (pithy), Sage at 400 (thoughtful) |
| `memorySettings.affinityGrowthRate` | How fast they warm up to people | Sunny at 0.08 (warms up fast), Vex at 0.02 (slow to trust) |
| `memorySettings.memoryCapacity` | How much they bother remembering | Sage at 150 (observant), Doofus at 50 (forgetful) |

Characters are stored as static ES module exports. Their runtime state (memory, affinity) is
stored in IndexedDB per-character.

---

## 5. LLM Adapter Layer

An abstraction layer providing a unified `LLMProvider` interface with three interchangeable backends.
The user chooses their preferred backend during first-run setup.

### 5.1 LLMProvider Interface

All backends implement a common interface:

```
LLMProvider
  ├── initialize()          → Load model / validate API key
  ├── chat(messages[])      → Generate a completion from message history
  ├── stream(messages[])    → Stream tokens as they're generated
  ├── isAvailable()         → Check if this backend can run in the current environment
  ├── getModelInfo()        → Return model name, context window size, capabilities
  └── dispose()             → Clean up resources (unload model, free memory)
```

### 5.2 Backend: WebLLM (WebGPU)

- **Library**: `@mlc-ai/web-llm`
- **How it works**: Downloads quantized model weights to the browser's Cache Storage, runs inference on the GPU via WebGPU API
- **Supported models** (curated list):
  - Llama-3.2-1B-Instruct-q4f16_1 (~700MB) — fast, good for casual chat
  - Phi-3.5-mini-instruct-q4f16_1 (~2GB) — better quality, needs more VRAM
  - SmolLM2-1.7B-Instruct-q4f16_1 (~1GB) — balanced option
- **Requirements**: WebGPU-capable browser (Chrome 113+, Edge 113+, Firefox Nightly)
- **Detection**: `navigator.gpu !== undefined`
- **Pros**: Best performance, GPU-accelerated, feels near-instant for small models
- **Cons**: Not all browsers support WebGPU; initial model download takes time

### 5.3 Backend: Wllama (WASM)

- **Library**: `wllama` (llama.cpp compiled to WebAssembly)
- **How it works**: Runs inference on the CPU using WASM SIMD instructions
- **Supported models**: GGUF-format models, similar curated list as WebLLM
- **Requirements**: Any modern browser with WASM support (effectively all)
- **Detection**: Fallback when WebGPU is unavailable
- **Pros**: Universal compatibility, works on older hardware
- **Cons**: Significantly slower than WebGPU (CPU-bound), may struggle with longer contexts

### 5.4 Backend: External API

- **Supported providers**:
  - **OpenAI** — endpoint: `https://api.openai.com/v1/chat/completions`
  - **Anthropic** — endpoint: `https://api.anthropic.com/v1/messages`
  - **Google Gemini** — endpoint: `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`
- **How it works**: User provides their own API key; app makes direct `fetch()` calls from the browser
- **Model selection**: User picks from a dropdown (gpt-4o, gpt-4o-mini, claude-sonnet, claude-haiku, gemini-2.0-flash, gemini-2.0-pro, etc.)
- **API key storage**: Encrypted at rest in IndexedDB using Web Crypto API (AES-GCM)
- **CORS**: All three providers' APIs support browser-origin requests
- **Pros**: Best model quality, large context windows, no local compute needed
- **Cons**: Requires internet, costs money, user must manage their own API key

**Provider-specific notes:**
- OpenAI and Gemini use similar request/response shapes (OpenAI-compatible chat format); Gemini also supports its native format
- Anthropic uses a distinct message format (system prompt is a separate top-level field)
- The LLM adapter normalizes all three into the common `LLMProvider` interface

### 5.5 Auto-Detection & Selection Flow

```
App starts
    │
    ├── Check navigator.gpu
    │     ├── Available → Show WebLLM as recommended default
    │     └── Not available → Show Wllama as free default
    │
    └── Always show "Use your own API key" option
              ├── OpenAI
              ├── Anthropic
              └── Google Gemini
```

On first run, the user sees a setup screen:
1. **User profile**: user enters their display name, age, and sex
2. Detected capabilities are highlighted (e.g., "Your browser supports WebGPU!")
3. User selects a backend
4. If in-browser: user picks a model from curated list, download begins with progress bar
5. If external API: user enters API key, selects model from dropdown
6. All selections are saved to IndexedDB settings

**Why age and sex?** These are baseline facts about the human user that all characters
should always know. Unlike learned facts (which are per-character and personality-driven),
these are provided upfront and injected into every character's system prompt context
so responses are contextually appropriate from the very first message.

---

## 6. Orchestrator (Message Dispatcher)

The orchestrator is a **thin dispatcher layer** — not a brain that decides who speaks. Its job
is to broadcast every message to all character agents, apply response probability weights,
sequence the resulting responses, and manage the feedback loop. **It is the only component
that knows which chat member is the human user.**

### 6.1 Core Responsibilities

| Responsibility | Description |
|---|---|
| **Broadcast** | Every message (human or bot) is dispatched to all character agents |
| **Probability weighting** | Assigns a `responseProbability` weight: high for human messages, low for bot messages |
| **Identity masking** | Strips human/bot metadata — agents only see sender name + content |
| **Response sequencing** | Collects agent responses, orders them with natural delays, renders sequentially |
| **Feedback loop** | Agent responses are themselves broadcast back (with low probability weight) |
| **Depth limiting** | Caps the chain reaction depth to prevent infinite bot-to-bot loops |

### 6.2 Message Dispatch Flow

```
Message arrives (from human user or from a bot character)
       │
       ▼
┌──────────────────────────────────────────────────────┐
│ Orchestrator determines response probability weight  │
│                                                      │
│   if sender === humanUserId:                         │
│       responseProbability = 1.0  (high bias)         │
│   else:                                              │
│       responseProbability = 0.15 (low bias)          │
│                                                      │
│   + check depth counter (skip if max depth reached)  │
└──────────────────┬───────────────────────────────────┘
                   │
                   │  Dispatch to ALL character agents (except sender):
                   │
                   │  payload = {
                   │    senderName: "Bala",        // display name only
                   │    content: "I had a bad day",
                   │    responseProbability: 1.0,   // orchestrator-assigned weight
                   │    recentHistory: [...],       // last N messages for context
                   │    depth: 0,                   // chain depth counter
                   │    userProfile: {              // always included for context
                   │      name: "Bala",
                   │      age: 28,
                   │      sex: "male"
                   │    }
                   │  }
                   │
       ┌───────────┼───────────┬───────────┬───────────┐
       ▼           ▼           ▼           ▼           ▼
    Sunny        Rex         Vex       Doofus       Sage
    Agent        Agent       Agent      Agent       Agent
       │           │           │           │           │
       ▼           ▼           ▼           ▼           ▼
   Responds?   Responds?   Responds?  Responds?   Responds?
   (YES, 0.9)  (YES, 0.7)  (NO, 0.25) (YES, 0.82) (NO, 0.28)
       │           │                      │
       ▼           ▼                      ▼
   Generate    Generate               Generate
   response    response               response
       │           │                      │
       └───────────┴──────────────────────┘
                   │
                   ▼
        ┌─────────────────────┐
        │ Orchestrator queues │
        │ responses, adds     │
        │ typing delays,      │
        │ renders in order    │
        └─────────┬───────────┘
                  │
                  ▼
        Each response re-enters orchestrator
        as a NEW message (with depth + 1,
        responseProbability = 0.15)
```

### 6.3 Response Probability Calculation

The orchestrator assigns a **base response probability** that gets combined with each agent's
own internal decision-making:

```
Final decision to respond = agent's internal assessment × orchestrator's probability weight
```

**Orchestrator-controlled weights:**

| Sender Type | `responseProbability` | Rationale |
|---|---|---|
| Human user | `1.0` | Characters should be highly engaged with the human |
| Bot character | `0.15` | Characters occasionally react to each other, but sparingly |
| System message | `0.0` | Never respond to system messages |

**Agent's internal assessment** (computed by each character independently):

- Topic relevance to character's interests
- Affinity toward the sender (from the character's own affinity store)
- Character's base chattiness (`responseTendency.baseRate`)
- Random factor for unpredictability

The agent doesn't know *why* the orchestrator assigned a certain probability weight — it just
factors it in alongside its own judgment. This keeps the human/bot distinction invisible to agents.

### 6.4 Depth Limiting (Preventing Infinite Loops)

Every message carries a `depth` counter:

- Human message: `depth = 0`
- Bot response to human message: `depth = 1`
- Bot response to that bot response: `depth = 2`
- At `depth >= maxDepth` (configurable, default: 2): orchestrator stops broadcasting

This means:
- Human says something → all bots are triggered (depth 0→1)
- Bot responses may trigger other bots (depth 1→2)
- Those secondary responses do NOT trigger further bots (depth 2 = max)

### 6.5 Response Sequencing

When multiple agents decide to respond:

1. Responses are collected into a queue
2. Each response is rendered with a randomized delay (500ms–2000ms) for natural "typing" feel
3. While waiting, a typing indicator shows the character's name
4. Responses are rendered in the order they complete (no fixed ordering)
5. Each rendered response is immediately broadcast back through the dispatcher (if depth allows)

### 6.6 What the Orchestrator Does NOT Do

- Does **not** decide which characters should speak (agents decide for themselves)
- Does **not** build prompts or inject memory (agents handle their own context)
- Does **not** know about character personalities or affinities
- Does **not** perform fact extraction (agents manage their own memory)

---

## 7. Memory System (Per-Character)

Every character agent has its own **private, independent memory system**. Characters decide
for themselves what to remember, what to forget, and how to feel about other chat members.
There is no shared memory — each character's understanding of the world is uniquely its own.

### 7.1 Per-Character Fact Store

**Purpose:** Each character independently stores facts it has learned about other chat members.
Different characters may remember different things about the same person, or even have
contradictory impressions.

**Schema (per-character):**
```
{
  id: auto-increment,
  characterId: 'sunny',                // Which character owns this memory
  aboutMember: 'Bala',                  // Who is this fact about (display name)
  key: 'occupation',                    // Fact identifier
  value: 'software engineer',          // Fact value
  source: 'msg_a1b2c3',               // Message ID where this was learned
  updatedAt: 1711100000000             // Last updated timestamp
}
```

**How facts are extracted (character-driven):**

Each character has its own `factExtractionPrompt` in its config, reflecting its personality:

- **Sunny** might remember: positive things, people's goals, what makes them happy
- **Rex** might remember: things that annoyed him, perceived injustices, strong opinions
- **Vex** might remember: embarrassing moments, contradictions, roast material
- **Doofus** might remember: random trivial details, misremembered facts, food mentions
- **Sage** might remember: emotional states, underlying motivations, patterns of behavior

After each message round, each character that participated runs its own fact extraction:
```
"Based on your personality and what matters to YOU, what facts from this
conversation would you remember? Consider what [sender] said and decide
if anything is worth storing. Return JSON: [{aboutMember, key, value}]
or empty array if nothing stood out to you."
```

**Memory capacity:** Each character has a `memoryCapacity` limit. When exceeded, the oldest
or lowest-relevance facts are pruned (character-specific pruning strategy).

**Injection into prompts:**
```
"Here's what you remember about the people in this chat:

About Bala:
- Works as a software engineer
- Had a bad day last Tuesday
- Likes classic rock

About Rex:
- Gets too worked up about small things
- Actually made a good point about pizza toppings once"
```

### 7.2 Affinity System (Per-Character Relationship Scores)

**Purpose:** Characters develop evolving feelings about other chat members over time,
similar to real-life relationships. These scores influence how likely a character is to
respond to someone and how warmly they engage.

**Schema:**
```
{
  id: auto-increment,
  characterId: 'vex',                  // Which character has this opinion
  aboutMember: 'Bala',                 // Who they have an opinion about
  affinity: 0.65,                      // -1.0 (dislike) to +1.0 (strong bond)
  interactionCount: 47,               // Total interactions with this member
  lastInteraction: 1711100000000,      // Timestamp of last interaction
  updatedAt: 1711100000000
}
```

**Affinity starts at 0.0 (neutral)** for every new member encountered.

**Affinity changes based on interactions:**

| Event | Affinity Change | Example |
|---|---|---|
| Member says something in character's interest area | +growth rate | Bala mentions philosophy → Sage's affinity for Bala increases |
| Member compliments or agrees with the character | +growth rate × 1.5 | "Good point, Sage!" → Sage likes Bala more |
| Member says something character finds annoying | −growth rate | Bala sends a pun → Rex's affinity decreases slightly |
| Member says something boring/irrelevant | No change | — |
| No interaction for a while | Decay toward neutral | Slow drift via `affinityDecayRate` |
| Member engages with character's enemy/rival | −growth rate × 0.5 | Bala agrees with Rex → Vex's affinity for Bala decreases slightly |

**How affinity is computed:**

After each interaction, the character's LLM is asked (as part of post-processing):
```
"Based on what [sender] just said, how does it make you feel about them?
Consider your personality and your current relationship.
Current affinity: 0.45
Reply with a JSON: { sentiment: 'positive'|'negative'|'neutral', intensity: 0.0-1.0 }"
```

The orchestrator then applies the growth/decay math:
```
newAffinity = oldAffinity + (sentiment × intensity × affinityGrowthRate)
clamped to [-1.0, +1.0]
```

**How affinity influences behavior:**

- **Response likelihood** — higher affinity → more likely to respond to that member
  - `responseProbability += affinity × affinityInfluence`
- **Response tone** — affinity is injected into the character's context:
  ```
  "Your current feelings about Bala: quite fond (0.65/1.0).
  Your current feelings about Rex: mildly annoyed (-0.25/1.0)."
  ```
- **Emergent dynamics** — characters may naturally:
  - Defend members they like
  - Snark at members they dislike
  - Ignore members they're neutral about
  - Form alliances or rivalries over time

### 7.3 Conversation Embeddings (Per-Character RAG)

**Purpose:** Each character can retrieve semantically relevant past conversations from its
own perspective.

**Embedding model:** `all-MiniLM-L6-v2` via Transformers.js (~23MB download)
- Shared embedding model (same vectors), but retrieval is character-scoped
- Produces 384-dimensional vectors

**Schema:**
```
{
  messageId: 'msg_a1b2c3',            // Reference to the message
  characterId: 'sunny',               // Which character stored this (or 'shared')
  vector: Float32Array(384),           // Embedding vector
  content: 'original message text',    // Cached for retrieval display
  senderName: 'Bala',                  // Who authored the message
  timestamp: 1711100000000
}
```

**Optimization:** Embeddings for messages are generated once (shared), but retrieval can
be filtered per-character based on which messages the character has "paid attention to."
In practice, all characters share the same embedding index but apply different relevance
weights based on their affinity scores toward the sender.

**Retrieval process:**
1. Embed the incoming message
2. Compute cosine similarity against stored embeddings
3. Weight results by the character's affinity toward each message's sender
4. Return top-K (default: 5) most relevant past messages
5. Filter out messages from the recent history window (avoid duplication)

### 7.4 Character's Autonomous Decision Pipeline

When a character agent receives a dispatched message, it runs this pipeline internally:

```
Incoming message (sender, content, responseProbability)
       │
       ▼
┌──────────────────┐
│ 1. Lookup        │  Retrieve affinity score for this sender
│    affinity      │  Retrieve relevant facts about this sender
└───────┬──────────┘
        │
        ▼
┌──────────────────┐
│ 2. Compute       │  responseProbability (from orchestrator)
│    engage score  │  × baseRate (character's chattiness)
│                  │  × topicRelevance (character's interests)
│                  │  + (affinity × affinityInfluence)
│                  │  + random jitter
└───────┬──────────┘
        │
        ├── score < silenceThreshold → STAY SILENT (no response)
        │
        ▼
┌──────────────────┐
│ 3. Build prompt  │  System prompt (personality)
│                  │  + User profile context (name, age, sex — always present)
│                  │  + "What you remember about [sender]: ..."
│                  │  + "Your feelings about people: ..."
│                  │  + RAG context (relevant past conversations) (Useful in the form of memory)
│                  │  + Recent chat history (last N messages)
│                  │  + Current message
└───────┬──────────┘
        │
        ▼
┌──────────────────┐
│ 4. Generate      │  Call LLM with character-specific settings
│    response      │  (temperature, maxTokens, etc.)
└───────┬──────────┘
        │
        ▼
┌──────────────────┐
│ 5. Post-process  │  Extract facts → store in character's fact store
│    (async)       │  Update affinity toward sender
│                  │  Generate & store message embedding
└──────────────────┘
```

### 7.5 Memory Budget & Context Window Management

Since LLM context windows are limited (especially for small in-browser models with 2K-4K
token windows), the memory system must be budget-conscious:

| Context Component | Token Budget (small model) | Token Budget (API model) |
|---|---|---|
| System prompt (character personality) | ~300 tokens | ~500 tokens |
| Facts about chat members | ~150 tokens | ~300 tokens |
| Affinity summary | ~50 tokens | ~80 tokens |
| RAG context | ~200 tokens (top 3) | ~500 tokens (top 5) |
| Recent chat history | ~600 tokens (last 5-8 msgs) | ~1800 tokens (last 15-20 msgs) |
| **Total prompt** | **~1300 tokens** | **~3180 tokens** |
| Response budget | ~300 tokens | ~500 tokens |

When the context budget is exceeded:
1. Reduce RAG results (fewer retrieved messages)
2. Truncate chat history (fewer recent messages)
3. Summarize known facts into a briefer format
4. Summarize older history into a brief recap (future optimization)

---

## 8. Data Storage

All application state is persisted in IndexedDB using **Dexie.js** as the access layer.
Dexie.js is chosen for its clean Promise-based API, indexing support, and lightweight footprint (~40KB).

### 8.1 Database Schema

**Database name:** `PersonaChatDB`

#### Table: `messages`

| Column | Type | Indexed | Description |
|---|---|---|---|
| `id` | string (UUID) | Primary | Unique message identifier |
| `timestamp` | number | Yes | Unix timestamp (ms) |
| `senderName` | string | Yes | Display name of sender (human name or character name) |
| `senderId` | string | Yes | Character ID or `'user'` — **only used by orchestrator internally** |
| `content` | string | No | Message text content |
| `type` | string | No | Message type: `'text'` (future: `'image'`, `'system'`) |
| `depth` | number | No | Chain depth (0 = human-initiated, 1+ = bot responses) |

#### Table: `character_facts`

Per-character private memory. Each character stores its own facts about other members.

| Column | Type | Indexed | Description |
|---|---|---|---|
| `id` | number | Primary (auto) | Auto-incrementing ID |
| `characterId` | string | Yes | Which character owns this memory |
| `aboutMember` | string | Yes | Display name of the member this fact is about |
| `key` | string | Yes | Fact identifier (e.g., `'occupation'`) |
| `value` | string | No | Fact value |
| `source` | string | No | Message ID where fact was learned |
| `updatedAt` | number | No | Last updated timestamp |

**Compound index:** `[characterId+aboutMember+key]` (unique) — ensures one fact per key per member per character.

#### Table: `affinity`

Per-character relationship scores toward each chat member.

| Column | Type | Indexed | Description |
|---|---|---|---|
| `id` | number | Primary (auto) | Auto-incrementing ID |
| `characterId` | string | Yes | Which character has this opinion |
| `aboutMember` | string | Yes | Display name of the member |
| `affinity` | number | No | Score from -1.0 (dislike) to +1.0 (strong bond) |
| `interactionCount` | number | No | Total interactions with this member |
| `lastInteraction` | number | No | Timestamp of last interaction |
| `updatedAt` | number | No | Last updated timestamp |

**Compound index:** `[characterId+aboutMember]` (unique) — one affinity record per member per character.

#### Table: `embeddings`

| Column | Type | Indexed | Description |
|---|---|---|---|
| `messageId` | string | Primary | Reference to messages table |
| `vector` | ArrayBuffer | No | 384-dim Float32Array stored as ArrayBuffer |
| `content` | string | No | Cached message text for quick retrieval |
| `senderName` | string | Yes | Who authored the message |
| `timestamp` | number | Yes | For time-based filtering |

#### Table: `settings`

| Column | Type | Indexed | Description |
|---|---|---|---|
| `key` | string | Primary | Setting name |
| `value` | any | No | Setting value (JSON-serializable) |

**Settings keys include:**
- `llm_backend` — `'webllm'` | `'wllama'` | `'openai'` | `'anthropic'` | `'gemini'`
- `llm_model` — selected model identifier
- `api_key_encrypted` — encrypted API key blob (when using external API)
- `api_key_iv` — initialization vector for AES-GCM decryption
- `theme` — `'light'` | `'dark'` | `'system'`
- `setup_complete` — boolean, whether first-run setup has been done
- `human_display_name` — the display name the human user chose
- `human_age` — the user's age (number)
- `human_sex` — the user's sex (string: `'male'` | `'female'` | `'non-binary'` | `'prefer not to say'`)
- `max_depth` — configurable chain reaction depth limit (default: 2)
- `bot_response_probability` — configurable base probability for bot-to-bot responses (default: 0.15)

#### Table: `character_overrides`

Stores per-character customization overrides (deviations from default config).

| Column | Type | Indexed | Description |
|---|---|---|---|
| `characterId` | string | Primary | Which character this overrides |
| `overrides` | object | No | JSON blob of overridden config fields |

### 8.2 Storage Estimates

| Data | Estimated Size per Item | Growth Rate | 1-Year Estimate |
|---|---|---|---|
| Messages | ~250 bytes | ~50/day | ~4.5 MB |
| Character Facts | ~150 bytes | ~10/day (×5 characters) | ~2.7 MB |
| Affinity Records | ~100 bytes | ~6 total (5 chars × ~1.2 members avg) | ~1 KB |
| Embeddings | ~1.6 KB (384 × 4 bytes + metadata) | ~50/day | ~28 MB |
| Settings | ~2 KB total | Static | ~2 KB |
| Character Overrides | ~500 bytes each | Static (5 chars) | ~2.5 KB |
| **Total** | | | **~35 MB** |

IndexedDB has no hard storage limit (browsers allocate based on available disk space, typically
up to 50% of free disk). 32 MB/year is well within comfortable limits.

---

## 9. UI Design

### 9.1 Layout Structure

A single-page application with three main areas:

```
┌──────────────────────────────────────────────────┐
│  Header: "Persona Chat" + ⚙️ Settings button     │
├────────────┬─────────────────────────────────────┤
│            │                                     │
│  Character │         Chat Area                   │
│  Sidebar   │                                     │
│  (collaps- │   Message bubbles with avatars      │
│   ible)    │   Character name + colored border   │
│            │   Typing indicators                 │
│  - Sunny   │                                     │
│  - Rex     │   ┌──────────────────────┐          │
│  - Vex     │   │ ☀️ Sunny            │          │
│  - Doofus  │   │ That's amazing!      │          │
│  - Sage    │   └──────────────────────┘          │
│            │        ┌──────────────────────┐     │
│            │        │ 😏 Vex              │     │
│            │        │ Sure, "amazing"...  │     │
│            │        └──────────────────────┘     │
│            │                                     │
│            ├─────────────────────────────────────┤
│            │  [Message input...        ] [Send]  │
├────────────┴─────────────────────────────────────┤
│  (Settings Modal - shown on demand)              │
│  LLM Backend · Model Selection · API Key · Theme │
└──────────────────────────────────────────────────┘
```

### 9.2 UI Components

**Chat Area:**
- Message bubbles styled per character (colored left border using character's `accentColor`)
- Character avatar (emoji) and name displayed above each message cluster
- User messages right-aligned with neutral styling
- Auto-scroll to bottom on new messages
- Timestamps shown on hover or at time intervals

**Typing Indicators:**
- "Vex is typing..." shown below the last message
- Character's avatar emoji displayed alongside the indicator
- Animated dots (CSS animation, no JS)
- Shown during LLM inference; replaced by the actual message when generation completes

**Input Bar:**
- Text input field (auto-growing textarea)
- Send button (or Enter key to send, Shift+Enter for newline)
- Disabled with a visual indicator while characters are responding

**Character Sidebar (collapsible):**
- List of all characters with avatar, name, and personality tagline
- Per-character affinity indicators (how each character feels about the human, shown as subtle mood icons)
- Visual indicator of who is currently "typing"
- Click a character to open per-character customization panel
- Can be collapsed to maximize chat area on small screens
- Hidden by default on mobile (accessible via hamburger menu)

**Settings Panel (modal):**
- LLM backend selection (radio buttons: WebLLM / Wllama / OpenAI / Anthropic)
- Model selection dropdown (populated based on selected backend)
- API key input field (for external API backends)
- Model download progress bar (for in-browser backends)
- Theme toggle (Light / Dark / System)
- Human profile configuration (display name, age, sex)
- Global parameters: max chain depth, bot-to-bot response probability
- Storage usage indicator
- "Clear all data" button with confirmation dialog

**Per-Character Customization Panel:**
- Accessible from sidebar by clicking a character
- Editable fields: system prompt, response tendency parameters, generation settings, memory settings
- Preview of character's current affinity scores toward all members
- "Reset to defaults" button
- Changes saved to `character_overrides` table in IndexedDB

### 9.3 Styling Approach

- **CSS Custom Properties** for theming:
  ```css
  :root {
    --bg-primary: #ffffff;
    --bg-secondary: #f5f5f5;
    --text-primary: #1a1a1a;
    --text-secondary: #666666;
    /* Character accent colors */
    --color-sunny: #FFB833;
    --color-rex: #E53935;
    --color-vex: #7B1FA2;
    --color-doofus: #43A047;
    --color-sage: #1565C0;
  }
  [data-theme="dark"] {
    --bg-primary: #1a1a1a;
    --bg-secondary: #2d2d2d;
    --text-primary: #e0e0e0;
    --text-secondary: #999999;
  }
  ```

- **No CSS framework** — hand-written CSS, keeping it minimal
- **Responsive breakpoints**: Mobile (< 768px), Tablet (768–1024px), Desktop (> 1024px)
- **No build step**: plain CSS file loaded via `<link>` tag

### 9.4 Rendering Approach

- All message content rendered as `textContent` (never `innerHTML`) to prevent XSS
- DOM updates via direct DOM manipulation (createElement, appendChild)
- Virtual scrolling considered for performance if message count exceeds ~1000 (Phase 5 optimization)
- No reactive framework — simple event-driven updates

---

## 10. Project Structure

```
persona_chat/
├── index.html                      # Single HTML page, entry point
├── css/
│   └── styles.css                  # All application styles
├── js/
│   ├── app.js                      # App initialization, wiring modules together
│   ├── ui/
│   │   ├── chat.js                 # Chat area rendering, message bubbles, scroll
│   │   ├── input.js                # Input bar, send handling, keyboard shortcuts
│   │   ├── sidebar.js              # Character sidebar, collapse/expand, affinity display
│   │   ├── settings.js             # Settings modal, backend selection, API key
│   │   └── character-config.js     # Per-character customization UI
│   ├── characters/
│   │   └── personas.js             # All 5 default character definitions (config objects)
│   ├── agents/
│   │   ├── character-agent.js      # Autonomous agent logic: decide, prompt-build, respond
│   │   └── agent-pipeline.js       # Decision pipeline: affinity lookup → engage score → generate
│   ├── llm/
│   │   ├── provider.js             # LLMProvider interface / base class
│   │   ├── webllm.js               # WebLLM (WebGPU) backend implementation
│   │   ├── wllama.js               # Wllama (WASM) backend implementation
│   │   └── api.js                  # OpenAI / Anthropic API backend implementation
│   ├── orchestrator/
│   │   └── dispatcher.js           # Message broadcaster, probability weighting, sequencing
│   ├── memory/
│   │   ├── fact-store.js           # Per-character fact extraction and storage
│   │   ├── affinity.js             # Per-character affinity score management
│   │   ├── embeddings.js           # Embedding generation (Transformers.js)
│   │   └── rag.js                  # RAG retrieval pipeline (similarity search)
│   └── storage/
│       └── db.js                   # Dexie.js database schema, migrations, access methods
├── assets/
│   └── avatars/                    # Character avatar images/SVGs (if not using emoji)
├── docs/
│   └── HIGH_LEVEL_DESIGN.md        # This document
├── lib/                            # Vendored dependencies (if not using CDN)
├── manifest.json                   # PWA manifest (Phase 5)
├── sw.js                           # Service worker (Phase 5)
└── LICENSE
```

### Module Dependency Graph

```
app.js
  ├── ui/chat.js
  ├── ui/input.js
  ├── ui/sidebar.js
  ├── ui/settings.js
  ├── ui/character-config.js
  ├── characters/personas.js
  ├── orchestrator/dispatcher.js               # Thin dispatcher
  │     └── agents/character-agent.js (×5)      # One per character
  │           ├── agents/agent-pipeline.js      # Decision + generation pipeline
  │           ├── memory/fact-store.js          # Per-character facts
  │           ├── memory/affinity.js            # Per-character affinity
  │           ├── memory/rag.js                 # Per-character RAG retrieval
  │           │     └── memory/embeddings.js    # Shared embedding generation
  │           ├── llm/provider.js               # Shared LLM adapter
  │           └── storage/db.js
  ├── llm/provider.js
  │     ├── llm/webllm.js
  │     ├── llm/wllama.js
  │     └── llm/api.js
  └── storage/db.js
```

---

## 11. Key Technical Decisions

| # | Decision | Choice | Alternatives Considered | Rationale |
|---|---|---|---|---|
| 1 | Frontend framework | Vanilla JS (ES modules) | React, Vue, Svelte | No build step required; simple deployment to GitHub Pages; keeps bundle size zero; sufficient for this app's complexity |
| 2 | Data storage | IndexedDB via Dexie.js | localStorage, OPFS | Handles large data well (embeddings, growing chat history); supports structured queries and indexing; Dexie provides clean async API |
| 3 | In-browser LLM (GPU) | WebLLM (`@mlc-ai/web-llm`) | llama.cpp WebGPU | Mature library, curated model zoo, good documentation, active maintenance |
| 4 | In-browser LLM (CPU fallback) | Wllama | ONNX Runtime Web | Better compatibility with GGUF model ecosystem; lighter weight |
| 5 | External LLM APIs | OpenAI + Anthropic + Gemini | Local Ollama only | Most popular providers; all support browser CORS; user likely already has a key for one of these |
| 6 | Embedding model | Transformers.js (`all-MiniLM-L6-v2`) | TF.js, custom embeddings | Small download (~23MB), good quality 384-dim vectors, runs in any browser, well-supported library |
| 7 | Agent architecture | Autonomous agents with dispatcher | Centralized turn manager | Each character is an independent agent that decides for itself; dispatcher just broadcasts with probability weights; more realistic group dynamics and emergent behavior |
| 8 | Deployment target | GitHub Pages (static) | Netlify, Vercel, self-hosted | Free, widely used, perfect for static sites with no server component |
| 9 | PWA support | Deferred to Phase 5 | Build from start | Core functionality should work first; PWA is an enhancement layer added on top |
| 10 | CSS approach | Custom properties + hand-written CSS | Tailwind, Bootstrap | No build step; full control; small file size; matches Vanilla JS philosophy |

---

## 12. Security Considerations

### 12.1 API Key Protection

- API keys for OpenAI/Anthropic are encrypted at rest using the **Web Crypto API**
- Encryption: **AES-GCM** (256-bit key)
- Key derivation: **PBKDF2** from a user-provided passphrase (or derived from a device-specific value)
- Stored in IndexedDB as:
  - `api_key_encrypted` — the ciphertext (ArrayBuffer)
  - `api_key_iv` — the initialization vector (ArrayBuffer)
  - Key material is never stored; derived on-the-fly when needed
- API keys are transmitted only to the user's chosen LLM API endpoint

### 12.2 XSS Prevention

- All user and AI-generated text is rendered using `textContent`, **never** `innerHTML`
- No user-provided content is ever interpreted as HTML or JavaScript
- DOM creation uses `document.createElement()` and property assignments

### 12.3 Content Security Policy

When self-hosting, the following CSP headers are recommended:
```
Content-Security-Policy:
  default-src 'self';
  script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net;
  connect-src 'self' https://api.openai.com https://api.anthropic.com https://generativelanguage.googleapis.com https://huggingface.co;
  style-src 'self' 'unsafe-inline';
  worker-src 'self' blob:;
```

- `wasm-unsafe-eval` is required for WASM-based inference (Wllama, Transformers.js)
- `connect-src` whitelist covers only the LLM API endpoints and model download CDN
- `worker-src blob:` allows Web Workers for background processing

### 12.4 Data Privacy

- **Zero telemetry** — no analytics, tracking, or data collection
- **No server** — all processing happens locally in the browser
- **No network calls** unless the user explicitly chooses an external API backend
- **Data never leaves the device** — IndexedDB storage is origin-scoped and sandboxed
- **User can delete all data** via a "Clear all data" button in settings

### 12.5 Input Validation

- Message length limits enforced on the input bar
- Character base configuration is static; runtime overrides are stored as JSON blobs in IndexedDB
- Character customization UI validates inputs and constrains ranges (e.g., temperature 0-1)
- API responses are treated as untrusted text and rendered safely

---

## 13. Deployment Strategy

### Primary: GitHub Pages

- The app is a collection of static files (HTML, CSS, JS) — no server needed
- Push to `main` branch (or a `gh-pages` branch), GitHub Pages serves it
- Custom domain optional
- HTTPS provided by default (required for WebGPU, Web Crypto, Service Workers)

### CDN Dependencies

External libraries are loaded via CDN (jsDelivr or unpkg) using ES module imports
and an importmap in `index.html`:

```html
<script type="importmap">
{
  "imports": {
    "dexie": "https://cdn.jsdelivr.net/npm/dexie@4/dist/dexie.min.mjs",
    "@mlc-ai/web-llm": "https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm/lib/index.js",
    "@xenova/transformers": "https://cdn.jsdelivr.net/npm/@xenova/transformers/dist/transformers.min.js"
  }
}
</script>
```

### Future: PWA (Phase 5)

- Add `manifest.json` with app name, icons, theme color
- Add `sw.js` service worker to cache the app shell and CDN dependencies
- Enables "Add to Home Screen" on mobile devices
- Full offline capability (even the CDN dependencies are cached)

---

## 14. Phased Implementation Roadmap

### Phase 1: Foundation

**Goal:** Get a working chat UI with character definitions and persistent storage.

| # | Task | Deliverable |
|---|---|---|
| 1.1 | Set up project structure | `index.html` + folder structure + ES module scaffold |
| 1.2 | Implement IndexedDB storage layer | `storage/db.js` with Dexie.js schema, CRUD methods for all tables |
| 1.3 | Build chat UI | Message list rendering, auto-scroll, message bubbles with character styling |
| 1.4 | Build input bar | Text input, send button, Enter/Shift+Enter handling |
| 1.5 | Define character personas | All 5 characters with system prompts, trigger affinities, style overrides |
| 1.6 | Wire up message persistence | Messages saved to and loaded from IndexedDB on send and on app start |

**Exit criteria:** User can type messages, they appear in the chat with proper styling, and they
persist across page reloads. Character definitions exist but don't generate responses yet.

---

### Phase 2: LLM Integration

**Goal:** Characters can generate responses using any of the three LLM backends.

| # | Task | Deliverable |
|---|---|---|
| 2.1 | Implement LLM provider interface | `llm/provider.js` base class with `chat()`, `stream()`, `isAvailable()` |
| 2.2 | Implement External API backend | `llm/api.js` — OpenAI and Anthropic support via `fetch()` |
| 2.3 | Implement WebLLM backend | `llm/webllm.js` — model loading, inference, streaming |
| 2.4 | Implement Wllama backend | `llm/wllama.js` — WASM model loading, inference |
| 2.5 | Build settings panel | Backend selection UI, model picker, API key entry, download progress |
| 2.6 | Auto-detection logic | Detect WebGPU availability, recommend appropriate backend |
| 2.7 | First-run setup flow | Guide new users through user profile (name, age, sex), backend selection, and model setup |

**Exit criteria:** User can select any LLM backend, and sending a message triggers a single
character's AI response in the chat. Settings persist across sessions.

---

### Phase 3: Autonomous Agents & Orchestration

**Goal:** Characters operate as independent autonomous agents, dispatched by the orchestrator.

| # | Task | Deliverable |
|---|---|---|
| 3.1 | Implement message dispatcher | `orchestrator/dispatcher.js` — broadcasts messages to all agents, manages probability weights |
| 3.2 | Implement character agent class | `agents/character-agent.js` — autonomous agent that receives messages and decides whether to respond |
| 3.3 | Implement agent decision pipeline | `agents/agent-pipeline.js` — affinity lookup → engage score → silence-or-respond logic |
| 3.4 | Per-character prompt building | Agent builds its own prompt using its personality, memory, and affinity context |
| 3.5 | Response sequencing with typing indicators | Dispatcher queues and renders responses with natural delays |
| 3.6 | Depth-limited chain reactions | Bot responses re-enter dispatcher with incremented depth; capped at configurable max |
| 3.7 | Identity masking | Dispatcher strips human/bot metadata, agents only see sender display names |

**Exit criteria:** Human sends a message, all 5 agents independently decide whether to respond.
Bot responses occasionally trigger other bots (depth-limited). Characters are unaware of who
is human. No infinite response loops.

---

### Phase 4: Memory & Affinity

**Goal:** Each character has private memory and develops evolving relationships with chat members.

| # | Task | Deliverable |
|---|---|---|
| 4.1 | Implement per-character fact store | `memory/fact-store.js` — character-scoped CRUD, personality-driven extraction |
| 4.2 | Implement affinity system | `memory/affinity.js` — per-character relationship scores, growth/decay math |
| 4.3 | Affinity-influenced response decisions | Agents factor affinity toward sender into their engage score |
| 4.4 | Character-specific fact extraction | Each character uses its own extraction prompt reflecting personality |
| 4.5 | Inject memory & affinity into prompts | Agent prompt includes facts about sender, affinity summary |
| 4.6 | Integrate Transformers.js | Load `all-MiniLM-L6-v2` for in-browser embedding generation |
| 4.7 | Implement embedding generation | `memory/embeddings.js` — embed new messages asynchronously |
| 4.8 | Implement affinity-weighted RAG | `memory/rag.js` — cosine similarity weighted by character's affinity toward message senders |
| 4.9 | Per-character customization UI | `ui/character-config.js` — edit personality, behavior, memory settings per character |
| 4.10 | Background processing | Fact extraction, affinity updates, and embedding generation run without blocking chat |

**Exit criteria:** Characters independently remember different facts about the user. Affinity
scores evolve over conversations — characters warm up or cool down toward members. Each
character's behavior parameters are customizable through the UI. Memory persists across sessions.

---

### Phase 5: Polish & PWA

**Goal:** Production-quality UX, mobile support, and installability.

| # | Task | Deliverable |
|---|---|---|
| 5.1 | Theme support | Light/dark/system theme toggle with CSS custom properties |
| 5.2 | Mobile-responsive layout | Sidebar collapse, touch-friendly input, adapted spacing |
| 5.3 | PWA manifest | `manifest.json` with icons, app name, theme color |
| 5.4 | Service worker | `sw.js` caching app shell + CDN dependencies for full offline |
| 5.5 | Model download UX | Progress bar, pause/resume, storage usage display |
| 5.6 | Export/import data | Download chat history + facts as JSON, import from file |
| 5.7 | Performance optimization | Virtual scrolling for long chats, lazy embedding loading |
| 5.8 | Error handling & edge cases | Graceful degradation, offline indicators, retry logic |

**Exit criteria:** App is installable on mobile, works fully offline, handles edge cases,
and provides a polished user experience.

---

## 15. Dependencies & Libraries

All dependencies are loaded via CDN as ES modules. No build tools, bundlers, or package
managers are required.

| Library | Version | Size | Purpose | CDN |
|---|---|---|---|---|
| **Dexie.js** | 4.x | ~40 KB | IndexedDB wrapper | jsDelivr |
| **@mlc-ai/web-llm** | latest | ~200 KB (JS) + model weights | WebGPU LLM inference | jsDelivr |
| **wllama** | latest | ~150 KB (JS) + WASM + model weights | WASM LLM inference (CPU fallback) | jsDelivr |
| **@xenova/transformers** | 2.x | ~50 KB (JS) + model weights (~23 MB) | In-browser embedding model for RAG | jsDelivr |

**Model weight sizes (downloaded once, cached):**

| Model | Size | Backend | Quality |
|---|---|---|---|
| Llama-3.2-1B-Instruct-q4f16 | ~700 MB | WebLLM | Good for casual chat |
| Phi-3.5-mini-instruct-q4f16 | ~2 GB | WebLLM | Better personality adherence |
| SmolLM2-1.7B-Instruct-q4f16 | ~1 GB | WebLLM / Wllama | Balanced |
| all-MiniLM-L6-v2 | ~23 MB | Transformers.js | Embedding model (always loaded) |

---

## 16. Open Questions & Future Considerations

### Open Questions

1. **Model size vs. personality fidelity** — Smaller in-browser models (1-3B params) may
   struggle to maintain distinct character voices consistently. Testing will determine whether
   the few-shot examples in system prompts are sufficient, or if model-specific fine-tuning
   tricks are needed.

2. **Token budget per-agent** — With each agent independently building its own prompt
   (personality + facts + affinity + RAG + history), token budgets may be tight for small
   models. The estimates in Section 7.5 are starting points and will need tuning.

3. **Affinity calibration** — The growth/decay rates for affinity scores will need empirical
   tuning. Too fast and relationships feel erratic; too slow and characters seem emotionless.
   The right balance likely varies per character.

4. **Inference cost of autonomous decisions** — Each message triggers ALL agents, each of
   which may call the LLM (even just to decide "stay silent"). For in-browser LLMs, this
   could be slow. Optimization strategies: batch the "should I respond?" decision into a
   lighter/shorter prompt, or use heuristic pre-filtering before LLM calls.

5. **Embedding model download timing** — The 23MB embedding model adds to first-load time.
   Should it be downloaded eagerly during setup, or lazily on first message? Lazy loading means
   the first few messages won't have RAG context.

6. **Bot-to-bot response quality** — With low probability weights (0.15), bot-to-bot exchanges
   should be rare. But when they happen, the depth limit of 2 may still produce stale content
   from small models. Quality testing will determine if additional relevance thresholds are needed.

7. **Affinity visibility** — Should the human user see how characters feel about them (affinity
   scores in the sidebar)? This could be entertaining but might break immersion if users try to
   "game" the scores.

8. **Per-character memory divergence** — Over time, characters will accumulate very different
   facts about the same person. This is by design, but it could lead to confusing contradictions
   in group conversations. Need to decide if this is a feature (realistic) or a problem to mitigate.

### Future Enhancements (Beyond v1)

- **User-created custom characters** — let users define their own character personas
- **Voice input/output** — Web Speech API for speech-to-text, TTS for character responses
- **Multiple chat rooms** — separate conversation threads with different character subsets
- **Inter-character affinity** — characters form opinions about *each other*, creating alliances and rivalries
- **Image sharing** — user sends images, characters react (requires multimodal model)
- **Group dynamics evolution** — characters develop running jokes, shared references, and evolving group culture
- **Export as narrative** — export chat history as a formatted story/script
- **Affinity-driven character arcs** — characters undergo personality shifts based on accumulated experiences

---

*This document will serve as the reference for all Low-Level Design (LLD) documents that follow.
Each phase/module will have its own LLD with implementation details, API contracts, and code-level specifications.*
