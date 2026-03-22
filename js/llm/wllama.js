// js/llm/wllama.js
import { LLMProvider } from './provider.js';

export const WLLAMA_MODELS = [
  {
    id: 'smollm2-1.7b-instruct-q4_k_m',
    name: 'SmolLM2 1.7B GGUF (1GB)',
    contextWindow: 2048,
    url: 'https://huggingface.co/user/model/resolve/main/model.gguf',
  },
];

export class WllamaProvider extends LLMProvider {
  constructor() {
    super();
    this._wllama = null;
    this._modelInfo = null;
  }

  async initialize(config, onProgress) {
    const { Wllama } = await import('wllama');

    const modelEntry = WLLAMA_MODELS.find(m => m.id === config.modelId);
    this._modelInfo = {
      id: config.modelId,
      name: modelEntry?.name ?? config.modelId,
      contextWindow: modelEntry?.contextWindow ?? 2048,
      backend: 'wllama',
    };

    this._wllama = new Wllama({
      'single-thread/wllama.wasm': 'path/to/wllama.wasm',
      'multi-thread/wllama.wasm': 'path/to/wllama-mt.wasm',
    });

    await this._wllama.loadModelFromUrl(modelEntry.url, {
      progressCallback: ({ loaded, total }) => {
        onProgress?.({
          loaded,
          total,
          status: `Downloading model: ${Math.round((loaded / total) * 100)}%`,
        });
      },
    });
  }

  async chat(messages, options = {}) {
    const prompt = this._formatPrompt(messages);

    const result = await this._wllama.createCompletion(prompt, {
      nPredict: options.maxTokens ?? 300,
      temperature: options.temperature ?? 0.7,
      top_p: options.topP ?? 0.9,
      stop: options.stop ?? [],
    });

    return {
      content: result.trim(),
      finishReason: 'stop',
    };
  }

  async *stream(messages, options = {}) {
    const prompt = this._formatPrompt(messages);

    const result = await this._wllama.createCompletion(prompt, {
      nPredict: options.maxTokens ?? 300,
      temperature: options.temperature ?? 0.7,
    });

    yield { token: result, done: true, content: result.trim() };
  }

  async isAvailable() {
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

  _formatPrompt(messages) {
    return messages.map(m => {
      if (m.role === 'system') return `<|system|>\n${m.content}<|end|>`;
      if (m.role === 'user') return `<|user|>\n${m.content}<|end|>`;
      if (m.role === 'assistant') return `<|assistant|>\n${m.content}<|end|>`;
      return '';
    }).join('\n') + '\n<|assistant|>\n';
  }
}
