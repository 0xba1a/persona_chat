// js/llm/webllm.js
import { LLMProvider } from './provider.js';

export const WEBLLM_MODELS = [
  {
    id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC',
    name: 'Llama 3.2 1B (700MB)',
    contextWindow: 4096,
    size: '~700MB',
  },
  {
    id: 'Phi-3.5-mini-instruct-q4f16_1-MLC',
    name: 'Phi 3.5 Mini (2GB)',
    contextWindow: 4096,
    size: '~2GB',
  },
  {
    id: 'SmolLM2-1.7B-Instruct-q4f16_1-MLC',
    name: 'SmolLM2 1.7B (1GB)',
    contextWindow: 2048,
    size: '~1GB',
  },
];

export class WebLLMProvider extends LLMProvider {
  constructor() {
    super();
    this._engine = null;
    this._modelId = null;
    this._modelInfo = null;
  }

  async initialize(config, onProgress) {
    const { CreateMLCEngine } = await import('@mlc-ai/web-llm');

    this._modelId = config.modelId;
    const modelEntry = WEBLLM_MODELS.find(m => m.id === config.modelId);

    this._modelInfo = {
      id: config.modelId,
      name: modelEntry?.name ?? config.modelId,
      contextWindow: modelEntry?.contextWindow ?? 4096,
      backend: 'webllm',
    };

    this._engine = await CreateMLCEngine(config.modelId, {
      initProgressCallback: (progress) => {
        onProgress?.({
          loaded: progress.progress,
          total: 1.0,
          status: progress.text,
        });
      },
    });
  }

  async chat(messages, options = {}) {
    const response = await this._engine.chat.completions.create({
      messages,
      temperature: options.temperature ?? 0.7,
      top_p: options.topP ?? 0.9,
      max_tokens: options.maxTokens ?? 300,
      presence_penalty: options.presencePenalty ?? 0.0,
    });

    return {
      content: response.choices[0].message.content,
      usage: response.usage ? {
        promptTokens: response.usage.prompt_tokens,
        completionTokens: response.usage.completion_tokens,
        totalTokens: response.usage.total_tokens,
      } : undefined,
      finishReason: response.choices[0].finish_reason,
    };
  }

  async *stream(messages, options = {}) {
    const chunks = await this._engine.chat.completions.create({
      messages,
      temperature: options.temperature ?? 0.7,
      top_p: options.topP ?? 0.9,
      max_tokens: options.maxTokens ?? 300,
      stream: true,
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
