# Module 2: LLM Interface — Low-Level Design

> **Module**: LLM Interface
> **Files**: `js/llm/provider.js`, `js/llm/api.js`, `js/llm/webllm.js`, `js/llm/wllama.js`
> **Dependencies**: Data Store module (for settings/keys), External CDNs (@mlc-ai/web-llm, wllama)
> **Consumers**: Chat Personas module (CharacterAgent calls LLM to generate responses)
> **HLD Reference**: Section 5 — LLM Adapter Layer

---

## 1. Module Overview

The LLM Interface module abstracts all LLM inference behind a single `LLMProvider` interface.
Three interchangeable backends implement this interface: WebLLM (WebGPU), Wllama (WASM), and
External API (OpenAI / Anthropic / Gemini). The Chat Personas module calls `provider.chat()`
without knowing or caring which backend is active.

**Key design principle:** All backends expose identical method signatures. Consumers never
import backend-specific code — they receive a `LLMProvider` instance from the factory function
and interact through the common interface only.

---

## 2. Responsibilities & Boundaries

### This Module Does

- Define the `LLMProvider` interface (base class) with `chat()`, `stream()`, etc.
- Implement three backends: WebLLM, Wllama, External API
- Normalize provider-specific request/response formats into the common interface
- Handle API key encryption/decryption via Web Crypto API
- Detect browser capabilities (WebGPU availability)
- Manage model lifecycle (loading, unloading, progress reporting)
- Provide a factory function to create the correct provider based on user settings

### This Module Does NOT Do

- Decide which character responds (that's Chat Personas)
- Build character-specific prompts (that's Chat Personas)
- Store or manage chat history (that's Data Store / Orchestrator)
- Present UI for backend selection (that's UI module)

### Interface Boundary

```
┌─────────────────────────────────────────────┐
│         Chat Personas Module                │
│                                             │
│  const result = await provider.chat(        │  ◄── Consumer calls provider.chat()
│    messages,                                │      with a standardized message array
│    { temperature: 0.8, maxTokens: 150 }     │
│  );                                         │
│  // result.content = "Oh great, another..." │
└──────────────────────┬──────────────────────┘
                       │
            ┌──────────▼──────────┐
            │   LLM Interface     │  ◄── THIS MODULE
            │   (LLMProvider)     │      Translates to backend-specific API calls
            └──────────┬──────────┘
                       │
         ┌─────────────┼─────────────┐
         ▼             ▼             ▼
    ┌─────────┐  ┌──────────┐  ┌──────────┐
    │ WebLLM  │  │ Wllama   │  │ External │
    │ (WebGPU)│  │ (WASM)   │  │ API      │
    └─────────┘  └──────────┘  └──────────┘
```

---

## 3. File Structure

```
js/llm/
├── provider.js     # LLMProvider base class + factory function + CryptoUtils
├── api.js          # ExternalAPIProvider (OpenAI, Anthropic, Gemini)
├── webllm.js       # WebLLMProvider (WebGPU inference)
└── wllama.js       # WllamaProvider (WASM inference)
```

---

## 4. Data Structures

### 4.1 Chat Message (LLM Format)

The standard message format passed to `provider.chat()`. This is the **LLM-level** message
format, not the app's `MessageRecord`. The Chat Personas module converts `MessageRecord`s
into this format when building prompts.

```javascript
/**
 * @typedef {Object} ChatMessage
 * @property {'system'|'user'|'assistant'} role  - Message role
 * @property {string} content                     - Message text
 */

// Example message array passed to provider.chat():
[
  { role: 'system', content: 'You are Vex, a member of a group chat...' },
  { role: 'user', content: 'Bala: I had a bad day' },
  { role: 'assistant', content: 'Vex: Oh no, tell me more... said no one ever.' },
  { role: 'user', content: 'Sunny: Aww, what happened?' },
  { role: 'user', content: 'Bala: I spilled coffee on my laptop' }
]
```

**Role mapping:**
- `system` — Character's system prompt (personality, memory context, affinity)
- `assistant` — Previous messages FROM this character (so the LLM continues in-voice)
- `user` — All other messages (from the human AND from other characters)

### 4.2 Generation Options

```javascript
/**
 * @typedef {Object} GenerationOptions
 * @property {number}  [temperature=0.7]     - Sampling temperature (0.0 - 2.0)
 * @property {number}  [topP=0.9]            - Top-p (nucleus) sampling
 * @property {number}  [maxTokens=300]       - Maximum number of tokens to generate
 * @property {number}  [presencePenalty=0.0]  - Presence penalty (-2.0 to 2.0)
 * @property {string[]} [stop]               - Stop sequences
 */
```

### 4.3 Chat Result

```javascript
/**
 * @typedef {Object} ChatResult
 * @property {string} content      - Generated text
 * @property {Object} [usage]      - Token usage (if available)
 * @property {number} [usage.promptTokens]
 * @property {number} [usage.completionTokens]
 * @property {number} [usage.totalTokens]
 * @property {string} [finishReason]  - 'stop' | 'length' | 'content_filter'
 */
```

### 4.4 Model Info

```javascript
/**
 * @typedef {Object} ModelInfo
 * @property {string} id              - Model identifier
 * @property {string} name            - Human-readable model name
 * @property {number} contextWindow   - Max context window in tokens
 * @property {string} backend         - 'webllm' | 'wllama' | 'openai' | 'anthropic' | 'gemini'
 */
```

### 4.5 Stream Chunk

```javascript
/**
 * @typedef {Object} StreamChunk
 * @property {string}  token       - Single token or token fragment
 * @property {boolean} done        - True if this is the final chunk
 * @property {string}  [content]   - Full accumulated content (on final chunk)
 */
```

---

## 5. Detailed Component Design

### 5.1 LLMProvider Base Class (`provider.js`)

The abstract base class that all backends extend. Defines the contract.

```javascript
// js/llm/provider.js

/**
 * Abstract base class for LLM providers.
 * All backends must extend this and implement all methods.
 */
export class LLMProvider {

  /**
   * Initialize the provider. Called once before first use.
   * - WebLLM/Wllama: downloads and loads the model
   * - External API: validates the API key
   * @param {Object} [config]            - Backend-specific config
   * @param {function} [onProgress]       - Progress callback: (progress: {loaded, total, status}) => void
   * @returns {Promise<void>}
   */
  async initialize(config, onProgress) {
    throw new Error('Not implemented');
  }

  /**
   * Generate a chat completion.
   * @param {ChatMessage[]} messages      - Array of {role, content} messages
   * @param {GenerationOptions} [options] - Temperature, maxTokens, etc.
   * @returns {Promise<ChatResult>}       - { content, usage?, finishReason? }
   */
  async chat(messages, options = {}) {
    throw new Error('Not implemented');
  }

  /**
   * Stream a chat completion. Yields tokens as they are generated.
   * @param {ChatMessage[]} messages
   * @param {GenerationOptions} [options]
   * @returns {AsyncGenerator<StreamChunk>}
   */
  async *stream(messages, options = {}) {
    throw new Error('Not implemented');
  }

  /**
   * Check if this backend can run in the current browser environment.
   * Does NOT check if a model is loaded — only if the backend is viable.
   * @returns {Promise<boolean>}
   */
  async isAvailable() {
    throw new Error('Not implemented');
  }

  /**
   * Get information about the currently loaded model.
   * @returns {ModelInfo}
   */
  getModelInfo() {
    throw new Error('Not implemented');
  }

  /**
   * Release resources: unload model, free GPU/WASM memory.
   * Safe to call multiple times.
   * @returns {Promise<void>}
   */
  async dispose() {
    throw new Error('Not implemented');
  }
}
```

---

### 5.2 Provider Factory (`provider.js`)

The factory function that creates the correct provider instance based on user settings.
This is the **only function** that consumer modules call to get a provider.

```javascript
// js/llm/provider.js (continued)

import dataStore from '../storage/data-store.js';

/**
 * Create and initialize the appropriate LLM provider based on stored settings.
 *
 * @param {function} [onProgress] - Progress callback for model downloads
 * @returns {Promise<LLMProvider>} An initialized, ready-to-use provider instance
 * @throws {Error} If no backend is configured or initialization fails
 *
 * Usage (in app.js or wherever the provider is first needed):
 *   const provider = await createProvider((p) => console.log(p.status));
 *   // provider is now ready to call .chat() or .stream()
 */
export async function createProvider(onProgress) {
  const backend = await dataStore.settings.get('llm_backend');
  const model = await dataStore.settings.get('llm_model');

  if (!backend) {
    throw new Error('No LLM backend configured. Run setup first.');
  }

  let provider;

  switch (backend) {
    case 'webllm': {
      const { WebLLMProvider } = await import('./webllm.js');
      provider = new WebLLMProvider();
      await provider.initialize({ modelId: model }, onProgress);
      break;
    }
    case 'wllama': {
      const { WllamaProvider } = await import('./wllama.js');
      provider = new WllamaProvider();
      await provider.initialize({ modelId: model }, onProgress);
      break;
    }
    case 'openai':
    case 'anthropic':
    case 'gemini': {
      const { ExternalAPIProvider } = await import('./api.js');
      provider = new ExternalAPIProvider();

      // Read encrypted API key and decrypt
      const encryptedKey = await dataStore.settings.get('api_key_encrypted');
      const iv = await dataStore.settings.get('api_key_iv');
      const apiKey = await CryptoUtils.decrypt(encryptedKey, iv);

      await provider.initialize({
        provider: backend,   // 'openai' | 'anthropic' | 'gemini'
        model: model,
        apiKey: apiKey
      });
      break;
    }
    default:
      throw new Error(`Unknown LLM backend: ${backend}`);
  }

  return provider;
}
```

**Caller example (app bootstrap):**
```javascript
// In js/app.js — during app initialization:
import { createProvider } from './llm/provider.js';

const llmProvider = await createProvider((progress) => {
  ui.showModelLoadProgress(progress);
});
// llmProvider is passed to CharacterAgent instances
```

---

### 5.3 CryptoUtils — API Key Encryption (`provider.js`)

API keys are encrypted at rest in IndexedDB. This utility handles encrypt/decrypt
using the Web Crypto API (AES-GCM with PBKDF2 key derivation).

```javascript
// js/llm/provider.js (continued)

export const CryptoUtils = {
  /**
   * Derive an AES-GCM key from a passphrase using PBKDF2.
   * The passphrase is derived from the browser's origin + a fixed salt,
   * providing basic device-binding without requiring user input.
   * @returns {Promise<CryptoKey>}
   */
  async _deriveKey() {
    const encoder = new TextEncoder();
    // Device-bound passphrase: origin provides some uniqueness
    const passphrase = encoder.encode(`persona-chat-${location.origin}`);
    const salt = encoder.encode('persona-chat-key-salt-v1');

    const baseKey = await crypto.subtle.importKey(
      'raw', passphrase, 'PBKDF2', false, ['deriveKey']
    );

    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  },

  /**
   * Encrypt a plaintext API key.
   * @param {string} plaintext - The API key
   * @returns {Promise<{encrypted: ArrayBuffer, iv: ArrayBuffer}>}
   */
  async encrypt(plaintext) {
    const key = await this._deriveKey();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(plaintext);

    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      encoded
    );

    return { encrypted, iv: iv.buffer };
  },

  /**
   * Decrypt an encrypted API key.
   * @param {ArrayBuffer} encrypted - Ciphertext
   * @param {ArrayBuffer} iv        - Initialization vector
   * @returns {Promise<string>}      - Decrypted API key
   */
  async decrypt(encrypted, iv) {
    const key = await this._deriveKey();
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(iv) },
      key,
      encrypted
    );
    return new TextDecoder().decode(decrypted);
  }
};
```

**Caller example (UI settings — saving an API key):**
```javascript
// In ui/settings.js — when user enters their API key:
import { CryptoUtils } from '../llm/provider.js';
import dataStore from '../storage/data-store.js';

const { encrypted, iv } = await CryptoUtils.encrypt(userEnteredApiKey);
await dataStore.settings.setMultiple({
  api_key_encrypted: encrypted,
  api_key_iv: iv
});
```

---

### 5.4 ExternalAPIProvider (`api.js`)

Handles OpenAI, Anthropic, and Gemini APIs. Normalizes their different
request/response formats into the common `ChatResult` shape.

```javascript
// js/llm/api.js
import { LLMProvider } from './provider.js';

// ─── Provider-specific endpoint and format configurations ───

const PROVIDER_CONFIG = {
  openai: {
    endpoint: 'https://api.openai.com/v1/chat/completions',
    buildHeaders: (apiKey) => ({
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    }),
    buildBody: (messages, model, options) => ({
      model,
      messages,
      temperature: options.temperature ?? 0.7,
      top_p: options.topP ?? 0.9,
      max_tokens: options.maxTokens ?? 300,
      presence_penalty: options.presencePenalty ?? 0.0,
      ...(options.stop && { stop: options.stop })
    }),
    parseResponse: (json) => ({
      content: json.choices[0].message.content,
      usage: json.usage ? {
        promptTokens: json.usage.prompt_tokens,
        completionTokens: json.usage.completion_tokens,
        totalTokens: json.usage.total_tokens
      } : undefined,
      finishReason: json.choices[0].finish_reason
    }),
    parseStreamChunk: (line) => {
      // SSE format: data: {...}
      if (!line.startsWith('data: ') || line === 'data: [DONE]') return null;
      const json = JSON.parse(line.slice(6));
      const delta = json.choices?.[0]?.delta?.content ?? '';
      const done = json.choices?.[0]?.finish_reason !== null;
      return { token: delta, done };
    }
  },

  anthropic: {
    endpoint: 'https://api.anthropic.com/v1/messages',
    buildHeaders: (apiKey) => ({
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true'
    }),
    buildBody: (messages, model, options) => {
      // Anthropic separates system prompt from messages
      const systemMsg = messages.find(m => m.role === 'system');
      const chatMsgs = messages
        .filter(m => m.role !== 'system')
        .map(m => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: m.content
        }));

      return {
        model,
        system: systemMsg?.content ?? '',
        messages: chatMsgs,
        max_tokens: options.maxTokens ?? 300,
        temperature: options.temperature ?? 0.7,
        top_p: options.topP ?? 0.9,
        ...(options.stop && { stop_sequences: options.stop })
      };
    },
    parseResponse: (json) => ({
      content: json.content[0].text,
      usage: json.usage ? {
        promptTokens: json.usage.input_tokens,
        completionTokens: json.usage.output_tokens,
        totalTokens: json.usage.input_tokens + json.usage.output_tokens
      } : undefined,
      finishReason: json.stop_reason
    }),
    parseStreamChunk: (event) => {
      // Anthropic SSE: event types + data lines
      if (event.type === 'content_block_delta') {
        return { token: event.delta?.text ?? '', done: false };
      }
      if (event.type === 'message_stop') {
        return { token: '', done: true };
      }
      return null;
    }
  },

  gemini: {
    // Endpoint is dynamic — model name is embedded in the URL
    endpoint: (model) =>
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    buildHeaders: (apiKey) => ({
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    }),
    buildBody: (messages, model, options) => {
      // Convert ChatMessage[] to Gemini's format
      const systemMsg = messages.find(m => m.role === 'system');
      const chatMsgs = messages.filter(m => m.role !== 'system');

      const contents = chatMsgs.map(m => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }]
      }));

      return {
        ...(systemMsg && {
          systemInstruction: { parts: [{ text: systemMsg.content }] }
        }),
        contents,
        generationConfig: {
          temperature: options.temperature ?? 0.7,
          topP: options.topP ?? 0.9,
          maxOutputTokens: options.maxTokens ?? 300,
          ...(options.stop && { stopSequences: options.stop })
        }
      };
    },
    parseResponse: (json) => ({
      content: json.candidates[0].content.parts[0].text,
      usage: json.usageMetadata ? {
        promptTokens: json.usageMetadata.promptTokenCount,
        completionTokens: json.usageMetadata.candidatesTokenCount,
        totalTokens: json.usageMetadata.totalTokenCount
      } : undefined,
      finishReason: json.candidates[0].finishReason
    }),
    parseStreamChunk: (json) => {
      const text = json.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      const done = json.candidates?.[0]?.finishReason === 'STOP';
      return { token: text, done };
    }
  }
};

// ─── Supported models per provider ───

const SUPPORTED_MODELS = {
  openai: [
    { id: 'gpt-4o', name: 'GPT-4o', contextWindow: 128000 },
    { id: 'gpt-4o-mini', name: 'GPT-4o Mini', contextWindow: 128000 },
    { id: 'gpt-4.1-nano', name: 'GPT-4.1 Nano', contextWindow: 1047576 },
  ],
  anthropic: [
    { id: 'claude-sonnet-4-20250514', name: 'Claude Sonnet', contextWindow: 200000 },
    { id: 'claude-haiku-4-20250514', name: 'Claude Haiku', contextWindow: 200000 },
  ],
  gemini: [
    { id: 'gemini-2.0-flash', name: 'Gemini 2.0 Flash', contextWindow: 1048576 },
    { id: 'gemini-2.5-flash-preview-05-20', name: 'Gemini 2.5 Flash', contextWindow: 1048576 },
  ]
};

// ─── ExternalAPIProvider Class ───

export class ExternalAPIProvider extends LLMProvider {

  constructor() {
    super();
    this._providerName = null;   // 'openai' | 'anthropic' | 'gemini'
    this._config = null;         // Provider config from PROVIDER_CONFIG
    this._model = null;          // Model identifier string
    this._apiKey = null;         // Decrypted API key (held in memory only)
    this._modelInfo = null;      // ModelInfo object
  }

  /**
   * @param {Object} config
   * @param {string} config.provider - 'openai' | 'anthropic' | 'gemini'
   * @param {string} config.model    - Model identifier
   * @param {string} config.apiKey   - Decrypted API key
   */
  async initialize(config) {
    this._providerName = config.provider;
    this._config = PROVIDER_CONFIG[config.provider];
    this._model = config.model;
    this._apiKey = config.apiKey;

    if (!this._config) {
      throw new Error(`Unsupported API provider: ${config.provider}`);
    }

    // Find model info from supported models list
    const modelEntry = SUPPORTED_MODELS[config.provider]
      ?.find(m => m.id === config.model);

    this._modelInfo = {
      id: config.model,
      name: modelEntry?.name ?? config.model,
      contextWindow: modelEntry?.contextWindow ?? 4096,
      backend: config.provider
    };

    // Validate key by making a minimal test request (optional, can be skipped)
    // For now, just validate that key is non-empty
    if (!this._apiKey) {
      throw new Error('API key is required');
    }
  }

  /**
   * @param {ChatMessage[]} messages
   * @param {GenerationOptions} options
   * @returns {Promise<ChatResult>}
   */
  async chat(messages, options = {}) {
    const endpoint = typeof this._config.endpoint === 'function'
      ? this._config.endpoint(this._model)
      : this._config.endpoint;

    const headers = this._config.buildHeaders(this._apiKey);
    const body = this._config.buildBody(messages, this._model, options);

    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `${this._providerName} API error (${response.status}): ${errorText}`
      );
    }

    const json = await response.json();
    return this._config.parseResponse(json);
  }

  /**
   * @param {ChatMessage[]} messages
   * @param {GenerationOptions} options
   * @returns {AsyncGenerator<StreamChunk>}
   */
  async *stream(messages, options = {}) {
    const endpoint = typeof this._config.endpoint === 'function'
      ? this._config.endpoint(this._model)
      : this._config.endpoint;

    const headers = this._config.buildHeaders(this._apiKey);
    const body = this._config.buildBody(messages, this._model, {
      ...options,
      stream: true
    });

    // Add stream flag to body (provider-specific)
    if (this._providerName === 'openai') body.stream = true;
    if (this._providerName === 'anthropic') body.stream = true;
    if (this._providerName === 'gemini') {
      // Gemini uses a different endpoint for streaming
      // endpoint changes to :streamGenerateContent?alt=sse
    }

    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `${this._providerName} streaming error (${response.status}): ${errorText}`
      );
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullContent = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop(); // Keep incomplete line in buffer

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;

        const chunk = this._config.parseStreamChunk(
          this._providerName === 'anthropic' ? JSON.parse(trimmed.replace(/^data: /, '')) :
          trimmed
        );

        if (chunk) {
          fullContent += chunk.token;
          yield {
            token: chunk.token,
            done: chunk.done,
            ...(chunk.done && { content: fullContent })
          };
          if (chunk.done) return;
        }
      }
    }
  }

  async isAvailable() {
    // External APIs are always "available" (requires internet, but we can't check that reliably)
    return true;
  }

  getModelInfo() {
    return this._modelInfo;
  }

  async dispose() {
    // Clear the in-memory API key reference
    this._apiKey = null;
  }
}
```

---

### 5.5 WebLLMProvider (`webllm.js`)

Wraps the `@mlc-ai/web-llm` library for GPU-accelerated inference.

```javascript
// js/llm/webllm.js
import { LLMProvider } from './provider.js';

// Supported WebLLM models (curated for chat quality vs. size)
const WEBLLM_MODELS = [
  {
    id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC',
    name: 'Llama 3.2 1B (700MB)',
    contextWindow: 4096,
    size: '~700MB'
  },
  {
    id: 'Phi-3.5-mini-instruct-q4f16_1-MLC',
    name: 'Phi 3.5 Mini (2GB)',
    contextWindow: 4096,
    size: '~2GB'
  },
  {
    id: 'SmolLM2-1.7B-Instruct-q4f16_1-MLC',
    name: 'SmolLM2 1.7B (1GB)',
    contextWindow: 2048,
    size: '~1GB'
  }
];

export { WEBLLM_MODELS };

export class WebLLMProvider extends LLMProvider {

  constructor() {
    super();
    this._engine = null;    // MLCEngine instance
    this._modelId = null;
    this._modelInfo = null;
  }

  /**
   * @param {Object} config
   * @param {string} config.modelId   - Model ID from WEBLLM_MODELS
   * @param {function} [onProgress]   - ({loaded, total, status}) => void
   */
  async initialize(config, onProgress) {
    const { CreateMLCEngine } = await import('@mlc-ai/web-llm');

    this._modelId = config.modelId;
    const modelEntry = WEBLLM_MODELS.find(m => m.id === config.modelId);

    this._modelInfo = {
      id: config.modelId,
      name: modelEntry?.name ?? config.modelId,
      contextWindow: modelEntry?.contextWindow ?? 4096,
      backend: 'webllm'
    };

    // CreateMLCEngine downloads the model (if not cached) and loads it
    this._engine = await CreateMLCEngine(config.modelId, {
      initProgressCallback: (progress) => {
        onProgress?.({
          loaded: progress.progress,        // 0.0 to 1.0
          total: 1.0,
          status: progress.text             // Human-readable status text
        });
      }
    });
  }

  async chat(messages, options = {}) {
    const response = await this._engine.chat.completions.create({
      messages,
      temperature: options.temperature ?? 0.7,
      top_p: options.topP ?? 0.9,
      max_tokens: options.maxTokens ?? 300,
      presence_penalty: options.presencePenalty ?? 0.0
    });

    return {
      content: response.choices[0].message.content,
      usage: response.usage ? {
        promptTokens: response.usage.prompt_tokens,
        completionTokens: response.usage.completion_tokens,
        totalTokens: response.usage.total_tokens
      } : undefined,
      finishReason: response.choices[0].finish_reason
    };
  }

  async *stream(messages, options = {}) {
    const chunks = await this._engine.chat.completions.create({
      messages,
      temperature: options.temperature ?? 0.7,
      top_p: options.topP ?? 0.9,
      max_tokens: options.maxTokens ?? 300,
      stream: true
    });

    let fullContent = '';
    for await (const chunk of chunks) {
      const token = chunk.choices[0]?.delta?.content ?? '';
      const done = chunk.choices[0]?.finish_reason !== null;
      fullContent += token;
      yield { token, done, ...(done && { content: fullContent }) };
    }
  }

  async isAvailable() {
    return typeof navigator !== 'undefined' && !!navigator.gpu;
  }

  getModelInfo() {
    return this._modelInfo;
  }

  async dispose() {
    if (this._engine) {
      await this._engine.unload();
      this._engine = null;
    }
  }
}
```

---

### 5.6 WllamaProvider (`wllama.js`)

Wraps the `wllama` library for CPU-based inference via WebAssembly.

```javascript
// js/llm/wllama.js
import { LLMProvider } from './provider.js';

const WLLAMA_MODELS = [
  {
    id: 'smollm2-1.7b-instruct-q4_k_m',
    name: 'SmolLM2 1.7B GGUF (1GB)',
    contextWindow: 2048,
    url: 'https://huggingface.co/user/model/resolve/main/model.gguf'
  }
];

export { WLLAMA_MODELS };

export class WllamaProvider extends LLMProvider {

  constructor() {
    super();
    this._wllama = null;     // Wllama instance
    this._modelInfo = null;
  }

  /**
   * @param {Object} config
   * @param {string} config.modelId
   * @param {function} [onProgress]
   */
  async initialize(config, onProgress) {
    const { Wllama } = await import('wllama');

    const modelEntry = WLLAMA_MODELS.find(m => m.id === config.modelId);
    this._modelInfo = {
      id: config.modelId,
      name: modelEntry?.name ?? config.modelId,
      contextWindow: modelEntry?.contextWindow ?? 2048,
      backend: 'wllama'
    };

    this._wllama = new Wllama({
      'single-thread/wllama.wasm': 'path/to/wllama.wasm',
      'multi-thread/wllama.wasm': 'path/to/wllama-mt.wasm'
    });

    await this._wllama.loadModelFromUrl(modelEntry.url, {
      progressCallback: ({ loaded, total }) => {
        onProgress?.({
          loaded,
          total,
          status: `Downloading model: ${Math.round((loaded / total) * 100)}%`
        });
      }
    });
  }

  async chat(messages, options = {}) {
    // Wllama uses a prompt string, not a message array
    // Convert messages to a single prompt string using chat template
    const prompt = this._formatPrompt(messages);

    const result = await this._wllama.createCompletion(prompt, {
      nPredict: options.maxTokens ?? 300,
      temperature: options.temperature ?? 0.7,
      top_p: options.topP ?? 0.9,
      stop: options.stop ?? []
    });

    return {
      content: result.trim(),
      finishReason: 'stop'
    };
  }

  async *stream(messages, options = {}) {
    const prompt = this._formatPrompt(messages);
    let fullContent = '';

    const result = await this._wllama.createCompletion(prompt, {
      nPredict: options.maxTokens ?? 300,
      temperature: options.temperature ?? 0.7,
      onNewToken: (token, piece, currentText) => {
        // Wllama calls this for each token
        // We accumulate in fullContent
        fullContent = currentText;
      }
    });

    // Note: Wllama's onNewToken is callback-based, not async-generator-based.
    // For a true streaming implementation, a wrapper converting callbacks
    // to an async iterator would be needed. For now, yield the full result.
    yield { token: result, done: true, content: result.trim() };
  }

  async isAvailable() {
    // WASM is supported in virtually all modern browsers
    return typeof WebAssembly !== 'undefined';
  }

  getModelInfo() {
    return this._modelInfo;
  }

  async dispose() {
    if (this._wllama) {
      await this._wllama.exit();
      this._wllama = null;
    }
  }

  /**
   * Convert ChatMessage[] to a single prompt string for Wllama.
   * Uses a simple ChatML-style format.
   * @private
   */
  _formatPrompt(messages) {
    return messages.map(m => {
      if (m.role === 'system') return `<|system|>\n${m.content}<|end|>`;
      if (m.role === 'user') return `<|user|>\n${m.content}<|end|>`;
      if (m.role === 'assistant') return `<|assistant|>\n${m.content}<|end|>`;
      return '';
    }).join('\n') + '\n<|assistant|>\n';
  }
}
```

---

## 6. Public Interface Summary

### Exports from `js/llm/provider.js`

| Export | Type | Purpose |
|---|---|---|
| `LLMProvider` | Class | Base class (for type checking / instanceof) |
| `createProvider(onProgress?)` | Function | Factory — creates and initializes the correct provider |
| `CryptoUtils` | Object | `.encrypt(plaintext)`, `.decrypt(encrypted, iv)` for API keys |

### Exports from `js/llm/api.js`

| Export | Type | Purpose |
|---|---|---|
| `ExternalAPIProvider` | Class | Used by factory. Also importable for type checking. |
| `SUPPORTED_MODELS` | Object | Model lists per provider. Used by UI settings for dropdowns. |

### Exports from `js/llm/webllm.js`

| Export | Type | Purpose |
|---|---|---|
| `WebLLMProvider` | Class | Used by factory |
| `WEBLLM_MODELS` | Array | Model list. Used by UI settings. |

### Exports from `js/llm/wllama.js`

| Export | Type | Purpose |
|---|---|---|
| `WllamaProvider` | Class | Used by factory |
| `WLLAMA_MODELS` | Array | Model list. Used by UI settings. |

### Common Method Reference (LLMProvider Interface)

| Method | Signature | Returns |
|---|---|---|
| `initialize(config, onProgress?)` | `(Object, Function?) → Promise<void>` | |
| `chat(messages, options?)` | `(ChatMessage[], GenerationOptions?) → Promise<ChatResult>` | `{ content, usage?, finishReason? }` |
| `stream(messages, options?)` | `(ChatMessage[], GenerationOptions?) → AsyncGenerator<StreamChunk>` | Yields `{ token, done, content? }` |
| `isAvailable()` | `() → Promise<boolean>` | |
| `getModelInfo()` | `() → ModelInfo` | `{ id, name, contextWindow, backend }` |
| `dispose()` | `() → Promise<void>` | |

---

## 7. How Consumers Use This Module

The Chat Personas module is the **only consumer** of `provider.chat()` and `provider.stream()`.
The UI module imports model lists for settings dropdowns and `CryptoUtils` for API key management.

### Chat Personas (Primary Consumer)

```javascript
// In agents/character-agent.js:
// The provider instance is injected via constructor (created in app.js)

class CharacterAgent {
  constructor(config, provider, dataStore) {
    this._config = config;
    this._provider = provider;   // ◄── LLMProvider instance
    this._dataStore = dataStore;
  }

  async onMessage(dispatchPayload) {
    // ... decision pipeline builds a messages array ...
    const messages = this._buildPrompt(dispatchPayload);

    // ──── INTERFACE BOUNDARY ────
    // CharacterAgent calls provider.chat() — this is where
    // Chat Personas module meets the LLM Interface module.
    const result = await this._provider.chat(
      messages,
      this._config.generationSettings  // { temperature, maxTokens, ... }
    );

    return result.content;
    // ──────────────────────────────
  }
}
```

### UI (Model Lists)

```javascript
// In ui/settings.js — populating model dropdown:
import { SUPPORTED_MODELS } from '../llm/api.js';
import { WEBLLM_MODELS } from '../llm/webllm.js';
import { WLLAMA_MODELS } from '../llm/wllama.js';

function populateModelDropdown(backend) {
  let models;
  switch (backend) {
    case 'webllm': models = WEBLLM_MODELS; break;
    case 'wllama': models = WLLAMA_MODELS; break;
    default: models = SUPPORTED_MODELS[backend] ?? [];
  }
  // ... render <option> elements ...
}
```

---

## 8. Error Handling

| Error Scenario | Handling |
|---|---|
| API key invalid (401/403) | `chat()` throws with error message; caller shows error in UI |
| Rate limit exceeded (429) | `chat()` throws; caller can implement retry with backoff |
| Network failure | `fetch()` rejects; caller handles offline scenario |
| Model not found | `initialize()` throws; factory propagates to app bootstrap |
| WebGPU not supported | `isAvailable()` returns false; factory falls back or throws |
| Context window exceeded | Provider returns truncated response; caller adjusts token budget |

All errors propagate as rejected Promises. The LLM Interface does not retry or swallow errors —
the caller (Chat Personas or UI) decides how to handle each case.

---

## 9. Security Considerations

- API keys are **never stored in plaintext** — always encrypted via `CryptoUtils` before
  being written to the Data Store
- API keys are decrypted **into memory only** when needed (inside `createProvider()`) and
  the in-memory reference is cleared on `dispose()`
- All API calls use HTTPS (enforced by the endpoint URLs)
- No API keys are logged, serialized to JSON, or included in error messages
- The `CryptoUtils._deriveKey()` uses `location.origin` as part of the passphrase,
  providing basic device binding — encrypted keys from one origin cannot be decrypted
  on another origin
