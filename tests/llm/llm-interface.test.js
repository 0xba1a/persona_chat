import { describe, it, expect, vi, beforeEach } from 'vitest';
import { LLMProvider, SUPPORTED_MODELS } from '../../js/llm/provider.js';
import { ExternalAPIProvider, PROVIDER_CONFIG } from '../../js/llm/api.js';

// ────────────────────────────────────────────
// LLMProvider Base Class
// ────────────────────────────────────────────
describe('LLMProvider base class', () => {
  it('throws "Not implemented" for all abstract methods', async () => {
    const provider = new LLMProvider();
    await expect(provider.initialize()).rejects.toThrow('Not implemented');
    await expect(provider.chat([])).rejects.toThrow('Not implemented');
    await expect(provider.isAvailable()).rejects.toThrow('Not implemented');
    expect(() => provider.getModelInfo()).toThrow('Not implemented');
    await expect(provider.dispose()).rejects.toThrow('Not implemented');
  });

  it('stream throws "Not implemented"', async () => {
    const provider = new LLMProvider();
    const gen = provider.stream([]);
    await expect(gen.next()).rejects.toThrow('Not implemented');
  });
});

// ────────────────────────────────────────────
// SUPPORTED_MODELS
// ────────────────────────────────────────────
describe('SUPPORTED_MODELS', () => {
  it('has entries for openai, anthropic, and gemini', () => {
    expect(SUPPORTED_MODELS.openai.length).toBeGreaterThan(0);
    expect(SUPPORTED_MODELS.anthropic.length).toBeGreaterThan(0);
    expect(SUPPORTED_MODELS.gemini.length).toBeGreaterThan(0);
  });

  it('all model entries have required fields', () => {
    for (const [, models] of Object.entries(SUPPORTED_MODELS)) {
      for (const model of models) {
        expect(model).toHaveProperty('id');
        expect(model).toHaveProperty('name');
        expect(model).toHaveProperty('contextWindow');
        expect(typeof model.id).toBe('string');
        expect(typeof model.contextWindow).toBe('number');
      }
    }
  });
});

// ────────────────────────────────────────────
// PROVIDER_CONFIG — request/response format
// ────────────────────────────────────────────
describe('PROVIDER_CONFIG', () => {
  describe('OpenAI config', () => {
    const config = PROVIDER_CONFIG.openai;

    it('builds correct headers', () => {
      const headers = config.buildHeaders('sk-test-key');
      expect(headers['Authorization']).toBe('Bearer sk-test-key');
      expect(headers['Content-Type']).toBe('application/json');
    });

    it('builds correct body', () => {
      const messages = [{ role: 'user', content: 'hello' }];
      const body = config.buildBody(messages, 'gpt-4o-mini', { temperature: 0.5, maxTokens: 100 });
      expect(body.model).toBe('gpt-4o-mini');
      expect(body.messages).toEqual(messages);
      expect(body.temperature).toBe(0.5);
      expect(body.max_tokens).toBe(100);
    });

    it('parses response correctly', () => {
      const json = {
        choices: [{ message: { content: 'Hello there!' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      };
      const result = config.parseResponse(json);
      expect(result.content).toBe('Hello there!');
      expect(result.usage.promptTokens).toBe(10);
      expect(result.usage.completionTokens).toBe(5);
      expect(result.finishReason).toBe('stop');
    });

    it('parseStreamChunk handles data lines', () => {
      expect(config.parseStreamChunk('data: [DONE]')).toBeNull();
      expect(config.parseStreamChunk('')).toBeNull();

      const chunk = config.parseStreamChunk(
        'data: {"choices":[{"delta":{"content":"Hi"},"finish_reason":null}]}'
      );
      expect(chunk.token).toBe('Hi');
      expect(chunk.done).toBe(false);
    });
  });

  describe('Anthropic config', () => {
    const config = PROVIDER_CONFIG.anthropic;

    it('builds correct headers', () => {
      const headers = config.buildHeaders('sk-ant-test');
      expect(headers['x-api-key']).toBe('sk-ant-test');
      expect(headers['anthropic-version']).toBe('2023-06-01');
    });

    it('separates system prompt from messages in body', () => {
      const messages = [
        { role: 'system', content: 'You are Vex' },
        { role: 'user', content: 'hello' },
        { role: 'assistant', content: 'hey' },
      ];
      const body = config.buildBody(messages, 'claude-sonnet-4-20250514', {});
      expect(body.system).toBe('You are Vex');
      expect(body.messages).toHaveLength(2);
      expect(body.messages[0].role).toBe('user');
      expect(body.messages[1].role).toBe('assistant');
    });

    it('parses response correctly', () => {
      const json = {
        content: [{ text: 'Sarcastic reply' }],
        usage: { input_tokens: 20, output_tokens: 10 },
        stop_reason: 'end_turn',
      };
      const result = config.parseResponse(json);
      expect(result.content).toBe('Sarcastic reply');
      expect(result.usage.promptTokens).toBe(20);
      expect(result.usage.totalTokens).toBe(30);
      expect(result.finishReason).toBe('end_turn');
    });

    it('parseStreamChunk handles content_block_delta and message_stop', () => {
      const delta = config.parseStreamChunk({ type: 'content_block_delta', delta: { text: 'hello' } });
      expect(delta.token).toBe('hello');
      expect(delta.done).toBe(false);

      const stop = config.parseStreamChunk({ type: 'message_stop' });
      expect(stop.done).toBe(true);

      expect(config.parseStreamChunk({ type: 'ping' })).toBeNull();
    });
  });

  describe('Gemini config', () => {
    const config = PROVIDER_CONFIG.gemini;

    it('endpoint is a function that embeds the model name', () => {
      const url = config.endpoint('gemini-2.0-flash');
      expect(url).toContain('gemini-2.0-flash');
      expect(url).toContain('generateContent');
    });

    it('builds correct headers', () => {
      const headers = config.buildHeaders('gemini-key');
      expect(headers['x-goog-api-key']).toBe('gemini-key');
    });

    it('builds body with systemInstruction and Gemini message format', () => {
      const messages = [
        { role: 'system', content: 'You are Sage' },
        { role: 'user', content: 'hello' },
        { role: 'assistant', content: 'greetings' },
      ];
      const body = config.buildBody(messages, 'gemini-2.0-flash', { temperature: 0.5 });
      expect(body.systemInstruction.parts[0].text).toBe('You are Sage');
      expect(body.contents).toHaveLength(2);
      expect(body.contents[0].role).toBe('user');
      expect(body.contents[1].role).toBe('model'); // Gemini uses 'model' not 'assistant'
      expect(body.generationConfig.temperature).toBe(0.5);
    });

    it('parses response correctly', () => {
      const json = {
        candidates: [{ content: { parts: [{ text: 'Wise words' }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 15, candidatesTokenCount: 8, totalTokenCount: 23 },
      };
      const result = config.parseResponse(json);
      expect(result.content).toBe('Wise words');
      expect(result.usage.promptTokens).toBe(15);
      expect(result.finishReason).toBe('STOP');
    });
  });
});

// ────────────────────────────────────────────
// ExternalAPIProvider
// ────────────────────────────────────────────
describe('ExternalAPIProvider', () => {
  let provider;

  beforeEach(() => {
    provider = new ExternalAPIProvider();
  });

  it('initialize sets model info correctly for a known model', async () => {
    await provider.initialize({
      provider: 'openai',
      model: 'gpt-4o-mini',
      apiKey: 'sk-test',
    });
    const info = provider.getModelInfo();
    expect(info.id).toBe('gpt-4o-mini');
    expect(info.name).toBe('GPT-4o Mini');
    expect(info.contextWindow).toBe(128000);
    expect(info.backend).toBe('openai');
  });

  it('initialize sets defaults for an unknown model', async () => {
    await provider.initialize({
      provider: 'openai',
      model: 'gpt-future-unknown',
      apiKey: 'sk-test',
    });
    const info = provider.getModelInfo();
    expect(info.name).toBe('gpt-future-unknown');
    expect(info.contextWindow).toBe(4096);
  });

  it('initialize throws for unsupported provider', async () => {
    await expect(provider.initialize({
      provider: 'llama-cloud',
      model: 'x',
      apiKey: 'k',
    })).rejects.toThrow('Unsupported API provider');
  });

  it('initialize throws when apiKey is missing', async () => {
    await expect(provider.initialize({
      provider: 'openai',
      model: 'gpt-4o-mini',
      apiKey: '',
    })).rejects.toThrow('API key is required');
  });

  it('isAvailable returns true', async () => {
    await provider.initialize({ provider: 'openai', model: 'gpt-4o-mini', apiKey: 'k' });
    expect(await provider.isAvailable()).toBe(true);
  });

  it('dispose clears the apiKey', async () => {
    await provider.initialize({ provider: 'openai', model: 'gpt-4o-mini', apiKey: 'secret' });
    await provider.dispose();
    expect(provider._apiKey).toBeNull();
  });

  it('chat calls fetch with correct OpenAI format and returns parsed result', async () => {
    await provider.initialize({ provider: 'openai', model: 'gpt-4o-mini', apiKey: 'sk-test' });

    const mockResponse = {
      ok: true,
      json: async () => ({
        choices: [{ message: { content: 'Generated response' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }),
    };
    globalThis.fetch = vi.fn().mockResolvedValue(mockResponse);

    const messages = [
      { role: 'system', content: 'You are Vex' },
      { role: 'user', content: 'Hello' },
    ];
    const result = await provider.chat(messages, { temperature: 0.8, maxTokens: 100 });

    expect(result.content).toBe('Generated response');
    expect(result.usage.promptTokens).toBe(10);
    expect(result.finishReason).toBe('stop');

    // Verify fetch was called with correct args
    expect(fetch).toHaveBeenCalledOnce();
    const [url, opts] = fetch.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(opts.method).toBe('POST');
    const body = JSON.parse(opts.body);
    expect(body.model).toBe('gpt-4o-mini');
    expect(body.temperature).toBe(0.8);
    expect(body.max_tokens).toBe(100);
  });

  it('chat calls Gemini with dynamic endpoint', async () => {
    await provider.initialize({ provider: 'gemini', model: 'gemini-2.0-flash', apiKey: 'gem-key' });

    const mockResponse = {
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: 'Gemini says hi' }] }, finishReason: 'STOP' }],
      }),
    };
    globalThis.fetch = vi.fn().mockResolvedValue(mockResponse);

    const result = await provider.chat([{ role: 'user', content: 'Hey' }]);
    expect(result.content).toBe('Gemini says hi');

    const [url] = fetch.mock.calls[0];
    expect(url).toContain('gemini-2.0-flash');
  });

  it('chat throws on non-ok response', async () => {
    await provider.initialize({ provider: 'openai', model: 'gpt-4o-mini', apiKey: 'sk-test' });

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      text: async () => 'Unauthorized',
    });

    await expect(provider.chat([{ role: 'user', content: 'Hi' }]))
      .rejects.toThrow('openai API error (401): Unauthorized');
  });

  it('chat with Anthropic separates system prompt', async () => {
    await provider.initialize({ provider: 'anthropic', model: 'claude-sonnet-4-20250514', apiKey: 'sk-ant' });

    const mockResponse = {
      ok: true,
      json: async () => ({
        content: [{ text: 'Claude response' }],
        stop_reason: 'end_turn',
      }),
    };
    globalThis.fetch = vi.fn().mockResolvedValue(mockResponse);

    const messages = [
      { role: 'system', content: 'You are Sage' },
      { role: 'user', content: 'Tell me something wise' },
    ];
    const result = await provider.chat(messages);
    expect(result.content).toBe('Claude response');

    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.system).toBe('You are Sage');
    expect(body.messages).toHaveLength(1);
  });
});
