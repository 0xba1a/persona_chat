// js/llm/provider.js
import dataStore from '../storage/data-store.js';

/**
 * Abstract base class for LLM providers.
 * All backends must extend this and implement all methods.
 */
export class LLMProvider {
  async initialize(config, onProgress) {
    throw new Error('Not implemented');
  }

  async chat(messages, options = {}) {
    throw new Error('Not implemented');
  }

  async *stream(messages, options = {}) {
    throw new Error('Not implemented');
  }

  async isAvailable() {
    throw new Error('Not implemented');
  }

  getModelInfo() {
    throw new Error('Not implemented');
  }

  async dispose() {
    throw new Error('Not implemented');
  }
}

// ─── CryptoUtils ───

export const CryptoUtils = {
  async _deriveKey() {
    const encoder = new TextEncoder();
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

  async decrypt(encrypted, iv) {
    const key = await this._deriveKey();
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(iv) },
      key,
      encrypted
    );
    return new TextDecoder().decode(decrypted);
  },
};

// ─── Supported Models ───

export const SUPPORTED_MODELS = {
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
  ],
};

// ─── Provider Factory ───

/**
 * Create and initialize the appropriate LLM provider based on stored settings.
 * @param {function} [onProgress] - Progress callback for model downloads
 * @returns {Promise<LLMProvider>}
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

      const encryptedKey = await dataStore.settings.get('api_key_encrypted');
      const iv = await dataStore.settings.get('api_key_iv');
      const apiKey = await CryptoUtils.decrypt(encryptedKey, iv);

      await provider.initialize({
        provider: backend,
        model,
        apiKey,
      });
      break;
    }
    default:
      throw new Error(`Unknown LLM backend: ${backend}`);
  }

  return provider;
}
