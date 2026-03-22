// js/llm/api.js
import { LLMProvider, SUPPORTED_MODELS } from './provider.js';

// ─── Provider-specific endpoint and format configurations ───

const PROVIDER_CONFIG = {
  openai: {
    endpoint: 'https://api.openai.com/v1/chat/completions',
    buildHeaders: (apiKey) => ({
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    }),
    buildBody: (messages, model, options) => ({
      model,
      messages,
      temperature: options.temperature ?? 0.7,
      top_p: options.topP ?? 0.9,
      max_tokens: options.maxTokens ?? 300,
      presence_penalty: options.presencePenalty ?? 0.0,
      ...(options.stop && { stop: options.stop }),
    }),
    parseResponse: (json) => ({
      content: json.choices[0].message.content,
      usage: json.usage ? {
        promptTokens: json.usage.prompt_tokens,
        completionTokens: json.usage.completion_tokens,
        totalTokens: json.usage.total_tokens,
      } : undefined,
      finishReason: json.choices[0].finish_reason,
    }),
    parseStreamChunk: (line) => {
      if (!line.startsWith('data: ') || line === 'data: [DONE]') return null;
      const json = JSON.parse(line.slice(6));
      const delta = json.choices?.[0]?.delta?.content ?? '';
      const done = json.choices?.[0]?.finish_reason !== null;
      return { token: delta, done };
    },
  },

  anthropic: {
    endpoint: 'https://api.anthropic.com/v1/messages',
    buildHeaders: (apiKey) => ({
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    }),
    buildBody: (messages, model, options) => {
      const systemMsg = messages.find(m => m.role === 'system');
      const chatMsgs = messages
        .filter(m => m.role !== 'system')
        .map(m => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: m.content,
        }));

      return {
        model,
        system: systemMsg?.content ?? '',
        messages: chatMsgs,
        max_tokens: options.maxTokens ?? 300,
        temperature: options.temperature ?? 0.7,
        top_p: options.topP ?? 0.9,
        ...(options.stop && { stop_sequences: options.stop }),
      };
    },
    parseResponse: (json) => ({
      content: json.content[0].text,
      usage: json.usage ? {
        promptTokens: json.usage.input_tokens,
        completionTokens: json.usage.output_tokens,
        totalTokens: json.usage.input_tokens + json.usage.output_tokens,
      } : undefined,
      finishReason: json.stop_reason,
    }),
    parseStreamChunk: (event) => {
      if (event.type === 'content_block_delta') {
        return { token: event.delta?.text ?? '', done: false };
      }
      if (event.type === 'message_stop') {
        return { token: '', done: true };
      }
      return null;
    },
  },

  gemini: {
    endpoint: (model) =>
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    buildHeaders: (apiKey) => ({
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    }),
    buildBody: (messages, model, options) => {
      const systemMsg = messages.find(m => m.role === 'system');
      const chatMsgs = messages.filter(m => m.role !== 'system');

      const contents = chatMsgs.map(m => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));

      return {
        ...(systemMsg && {
          systemInstruction: { parts: [{ text: systemMsg.content }] },
        }),
        contents,
        generationConfig: {
          temperature: options.temperature ?? 0.7,
          topP: options.topP ?? 0.9,
          maxOutputTokens: options.maxTokens ?? 300,
          ...(options.stop && { stopSequences: options.stop }),
        },
      };
    },
    parseResponse: (json) => ({
      content: json.candidates[0].content.parts[0].text,
      usage: json.usageMetadata ? {
        promptTokens: json.usageMetadata.promptTokenCount,
        completionTokens: json.usageMetadata.candidatesTokenCount,
        totalTokens: json.usageMetadata.totalTokenCount,
      } : undefined,
      finishReason: json.candidates[0].finishReason,
    }),
    parseStreamChunk: (json) => {
      const text = json.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      const done = json.candidates?.[0]?.finishReason === 'STOP';
      return { token: text, done };
    },
  },
};

export { PROVIDER_CONFIG };

export class ExternalAPIProvider extends LLMProvider {
  constructor() {
    super();
    this._providerName = null;
    this._config = null;
    this._model = null;
    this._apiKey = null;
    this._modelInfo = null;
  }

  async initialize(config) {
    this._providerName = config.provider;
    this._config = PROVIDER_CONFIG[config.provider];
    this._model = config.model;
    this._apiKey = config.apiKey;

    if (!this._config) {
      throw new Error(`Unsupported API provider: ${config.provider}`);
    }

    const modelEntry = SUPPORTED_MODELS[config.provider]
      ?.find(m => m.id === config.model);

    this._modelInfo = {
      id: config.model,
      name: modelEntry?.name ?? config.model,
      contextWindow: modelEntry?.contextWindow ?? 4096,
      backend: config.provider,
    };

    if (!this._apiKey) {
      throw new Error('API key is required');
    }
  }

  async chat(messages, options = {}) {
    const endpoint = typeof this._config.endpoint === 'function'
      ? this._config.endpoint(this._model)
      : this._config.endpoint;

    const headers = this._config.buildHeaders(this._apiKey);
    const body = this._config.buildBody(messages, this._model, options);

    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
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

  async *stream(messages, options = {}) {
    const endpoint = typeof this._config.endpoint === 'function'
      ? this._config.endpoint(this._model)
      : this._config.endpoint;

    const headers = this._config.buildHeaders(this._apiKey);
    const body = this._config.buildBody(messages, this._model, {
      ...options,
      stream: true,
    });

    if (this._providerName === 'openai') body.stream = true;
    if (this._providerName === 'anthropic') body.stream = true;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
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
      buffer = lines.pop();

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;

        const chunk = this._config.parseStreamChunk(
          this._providerName === 'anthropic'
            ? JSON.parse(trimmed.replace(/^data: /, ''))
            : trimmed
        );

        if (chunk) {
          fullContent += chunk.token;
          yield {
            token: chunk.token,
            done: chunk.done,
            ...(chunk.done && { content: fullContent }),
          };
          if (chunk.done) return;
        }
      }
    }
  }

  async isAvailable() {
    return true;
  }

  getModelInfo() {
    return this._modelInfo;
  }

  async dispose() {
    this._apiKey = null;
  }
}
