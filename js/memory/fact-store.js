// js/memory/fact-store.js

/**
 * Extract facts from a message using the character's personality-driven extraction prompt.
 */
export async function extractFacts(config, provider, dataStore, senderName, senderContent, recentHistory) {
  const prompt = [
    {
      role: 'system',
      content: `You are analyzing a conversation as ${config.name}. ${config.memorySettings.factExtractionPrompt}

Extract facts worth remembering. Return a JSON array of objects: [{"aboutMember": "name", "key": "fact_type", "value": "fact_value"}]
Return an empty array [] if nothing stood out.
Return ONLY the JSON array, no other text.`,
    },
    {
      role: 'user',
      content: `${senderName} said: "${senderContent}"

Recent context:
${recentHistory.slice(-5).map(m => `${m.senderName}: ${m.content}`).join('\n')}`,
    },
  ];

  const result = await provider.chat(prompt, {
    temperature: 0.3,
    maxTokens: 200,
  });

  let extracted;
  try {
    extracted = JSON.parse(result.content);
  } catch {
    return;
  }

  if (!Array.isArray(extracted)) return;

  for (const fact of extracted) {
    if (fact.aboutMember && fact.key && fact.value) {
      await dataStore.characterFacts.save({
        characterId: config.id,
        aboutMember: fact.aboutMember,
        key: fact.key,
        value: String(fact.value),
        source: '',
        updatedAt: Date.now(),
      });
    }
  }
}

/**
 * Prune oldest facts if the character has exceeded their memory capacity.
 */
export async function pruneFacts(config, dataStore) {
  const count = await dataStore.characterFacts.countForCharacter(config.id);
  if (count > config.memorySettings.memoryCapacity) {
    const excess = count - config.memorySettings.memoryCapacity;
    await dataStore.characterFacts.pruneOldest(config.id, excess);
  }
}
