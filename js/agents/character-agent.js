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

  get id() { return this._config.id; }
  get name() { return this._config.name; }
  get config() { return this._config; }

  /**
   * Main entry point — called by the Orchestrator for every dispatched message.
   * @param {DispatchPayload} payload
   * @returns {Promise<AgentResponse>}
   */
  async onMessage(payload) {
    const { senderName, content, responseProbability, recentHistory, depth, userProfile } = payload;

    // Step 1: Lookup affinity toward sender
    const senderAffinity = await this._dataStore.affinity.get(this._config.id, senderName);

    // Step 2: Compute engagement score
    const engageScore = computeEngageScore({
      responseProbability,
      baseRate: this._config.responseTendency.baseRate,
      interestTopics: this._config.responseTendency.interestTopics,
      disinterestTopics: this._config.responseTendency.disinterestTopics,
      affinityScore: senderAffinity?.affinity ?? 0.0,
      affinityInfluence: this._config.responseTendency.affinityInfluence,
      messageContent: content,
    });

    // Step 3: Decide — should this character respond?
    if (engageScore < this._config.responseTendency.silenceThreshold) {
      return { responded: false, agentId: this._config.id };
    }

    // Step 4: Retrieve RAG context
    const ragContext = await retrieveRelevant(
      content,
      this._config.id,
      this._dataStore,
      { topK: 5, affinities: await this._dataStore.affinity.getAllForCharacter(this._config.id) }
    );

    // Step 5: Get all facts this character knows
    const allFacts = await this._dataStore.characterFacts.getAllForCharacter(this._config.id);

    // Step 6: Get all affinity scores
    const allAffinities = await this._dataStore.affinity.getAllForCharacter(this._config.id);

    // Step 7: Build the LLM prompt
    const messages = buildPrompt({
      config: this._config,
      userProfile,
      senderName,
      content,
      recentHistory,
      facts: allFacts,
      affinities: allAffinities,
      ragContext,
      modelContextWindow: this._provider.getModelInfo().contextWindow,
    });

    // Step 8: Generate response via LLM
    const result = await this._provider.chat(messages, this._config.generationSettings);
    const responseContent = result.content.trim();

    // Step 9: Post-processing (async, non-blocking)
    this._postProcess(senderName, content, responseContent, payload);

    return {
      responded: true,
      content: responseContent,
      agentId: this._config.id,
    };
  }

  /**
   * Async post-processing: fact extraction, affinity update, embedding.
   * @private
   */
  async _postProcess(senderName, senderContent, responseContent, payload) {
    try {
      await extractFacts(
        this._config,
        this._provider,
        this._dataStore,
        senderName,
        senderContent,
        payload.recentHistory
      );

      await pruneFacts(this._config, this._dataStore);

      await updateAffinity(
        this._config,
        this._provider,
        this._dataStore,
        senderName,
        senderContent
      );

      await generateEmbedding(this._dataStore, {
        messageId: crypto.randomUUID(),
        content: responseContent,
        senderName: this._config.name,
        timestamp: Date.now(),
      });
    } catch (err) {
      console.error(`[${this._config.name}] Post-processing error:`, err);
    }
  }

  /**
   * Update this agent's configuration.
   * @param {CharacterConfig} newConfig
   */
  updateConfig(newConfig) {
    this._config = newConfig;
  }
}
