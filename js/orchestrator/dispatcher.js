// js/orchestrator/dispatcher.js

export class Dispatcher {
  /**
   * @param {import('../storage/data-store.js').DataStore} dataStore
   */
  constructor(dataStore) {
    this._dataStore = dataStore;

    // Agent registry
    this._agents = [];

    // Human identity
    this._humanUserId = 'user';
    this._humanDisplayName = null;
    this._userProfile = null;

    // Configuration
    this._maxDepth = 2;
    this._botResponseProbability = 0.15;
    this._historyCount = 15;

    // UI Callbacks
    this.onMessageRendered = null;
    this.onTypingStart = null;
    this.onTypingStop = null;
    this.onDispatchComplete = null;
  }

  // ── Initialization ──

  async initialize() {
    const settings = await this._dataStore.settings.getMultiple([
      'human_display_name', 'human_age', 'human_sex',
      'max_depth', 'bot_response_probability',
    ]);

    this._humanDisplayName = settings.human_display_name ?? 'User';
    this._userProfile = {
      name: this._humanDisplayName,
      age: settings.human_age ?? 0,
      sex: settings.human_sex ?? 'prefer not to say',
    };
    this._maxDepth = settings.max_depth ?? 2;
    this._botResponseProbability = settings.bot_response_probability ?? 0.15;
  }

  // ── Agent Registration ──

  registerAgent(agent) {
    if (this._agents.some(a => a.id === agent.id)) {
      throw new Error(`Agent already registered: ${agent.id}`);
    }
    this._agents.push(agent);
  }

  unregisterAgent(agentId) {
    this._agents = this._agents.filter(a => a.id !== agentId);
  }

  getRegisteredAgentIds() {
    return this._agents.map(a => a.id);
  }

  // ── Message Handling ──

  async handleMessage(content) {
    if (!content.trim()) return;

    const messageRecord = {
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      senderName: this._humanDisplayName,
      senderId: this._humanUserId,
      content: content.trim(),
      type: 'text',
      depth: 0,
    };

    await this._dataStore.messages.save(messageRecord);

    this.onMessageRendered?.({
      ...messageRecord,
      isHuman: true,
    });

    await this._dispatch(messageRecord, 0);
  }

  // ── Internal: Dispatch Pipeline ──

  async _dispatch(message, depth) {
    if (depth >= this._maxDepth) {
      this.onDispatchComplete?.();
      return;
    }

    const isHuman = message.senderId === this._humanUserId;
    const responseProbability = isHuman ? 1.0 : this._botResponseProbability;

    const recentHistory = await this._dataStore.messages.getRecent(this._historyCount);

    const payload = {
      senderName: message.senderName,
      content: message.content,
      responseProbability,
      recentHistory,
      depth,
      userProfile: this._userProfile,
    };

    const responsePromises = this._agents
      .filter(agent => agent.id !== message.senderId)
      .map(agent => this._invokeAgent(agent, payload));

    const results = await Promise.allSettled(responsePromises);

    const responses = results
      .filter(r => r.status === 'fulfilled' && r.value?.responded)
      .map(r => r.value);

    results
      .filter(r => r.status === 'rejected')
      .forEach(r => console.error('Agent error:', r.reason));

    if (responses.length > 0) {
      await this._sequenceResponses(responses, depth);
    } else {
      this.onDispatchComplete?.();
    }
  }

  async _invokeAgent(agent, payload) {
    return agent.onMessage(payload);
  }

  async _sequenceResponses(responses, currentDepth) {
    const shuffled = this._shuffle([...responses]);

    for (let i = 0; i < shuffled.length; i++) {
      const response = shuffled[i];
      const agent = this._agents.find(a => a.id === response.agentId);
      if (!agent) continue;

      this.onTypingStart?.(agent.name);

      const typingDelay = this._computeTypingDelay(response.content);
      await this._sleep(typingDelay);

      this.onTypingStop?.(agent.name);

      const botMessage = {
        id: crypto.randomUUID(),
        timestamp: Date.now(),
        senderName: agent.name,
        senderId: agent.id,
        content: response.content,
        type: 'text',
        depth: currentDepth + 1,
      };

      await this._dataStore.messages.save(botMessage);

      this.onMessageRendered?.({
        ...botMessage,
        isHuman: false,
      });

      if (currentDepth + 1 < this._maxDepth && i === shuffled.length - 1) {
        await this._dispatch(botMessage, currentDepth + 1);
      }
    }

    if (currentDepth + 1 >= this._maxDepth) {
      this.onDispatchComplete?.();
    }
  }

  // ── Utility Methods ──

  _computeTypingDelay(content) {
    const baseDelay = 500;
    const perCharDelay = 10;
    const maxDelay = 2500;
    const jitter = (Math.random() - 0.5) * 400;
    return Math.min(maxDelay, baseDelay + content.length * perCharDelay + jitter);
  }

  _shuffle(array) {
    for (let i = array.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
  }

  _sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  // ── History Loading ──

  async loadHistory(count = 50) {
    const messages = await this._dataStore.messages.getRecent(count);
    return messages.map(msg => ({
      ...msg,
      isHuman: msg.senderId === this._humanUserId,
    }));
  }
}
