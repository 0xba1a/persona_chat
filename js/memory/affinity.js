// js/memory/affinity.js

/**
 * Update a character's affinity toward a sender based on the latest message.
 */
export async function updateAffinity(config, provider, dataStore, senderName, senderContent) {
  const current = await dataStore.affinity.get(config.id, senderName);
  const currentScore = current?.affinity ?? 0.0;
  const currentCount = current?.interactionCount ?? 0;

  const prompt = [
    {
      role: 'system',
      content: `You are ${config.name}. Given what someone just said in the group chat, assess how it makes you feel about them. Consider your personality.
Current relationship score with this person: ${currentScore.toFixed(2)} (scale: -1.0 = dislike, 0.0 = neutral, 1.0 = strong bond)
Reply with ONLY a JSON object: {"sentiment": "positive"|"negative"|"neutral", "intensity": 0.0 to 1.0}`,
    },
    {
      role: 'user',
      content: `${senderName} said: "${senderContent}"`,
    },
  ];

  const result = await provider.chat(prompt, { temperature: 0.3, maxTokens: 50 });

  let assessment;
  try {
    assessment = JSON.parse(result.content);
  } catch {
    return;
  }

  if (!assessment.sentiment || typeof assessment.intensity !== 'number') return;

  const sentimentMultiplier =
    assessment.sentiment === 'positive' ? 1 :
    assessment.sentiment === 'negative' ? -1 : 0;

  const delta = sentimentMultiplier * assessment.intensity * config.memorySettings.affinityGrowthRate;
  const newScore = Math.max(-1.0, Math.min(1.0, currentScore + delta));

  await dataStore.affinity.upsert(config.id, senderName, {
    affinity: newScore,
    interactionCount: currentCount + 1,
    lastInteraction: Date.now(),
  });
}

/**
 * Apply time-based affinity decay for a character.
 */
export async function decayAffinities(config, dataStore) {
  const allAffinities = await dataStore.affinity.getAllForCharacter(config.id);
  const now = Date.now();

  for (const record of allAffinities) {
    const hoursSinceInteraction = (now - record.lastInteraction) / (1000 * 60 * 60);
    if (hoursSinceInteraction < 1) continue;

    const decayAmount = config.memorySettings.affinityDecayRate * hoursSinceInteraction;
    const decayed = record.affinity > 0
      ? Math.max(0, record.affinity - decayAmount)
      : Math.min(0, record.affinity + decayAmount);

    if (decayed !== record.affinity) {
      await dataStore.affinity.upsert(config.id, record.aboutMember, {
        affinity: decayed,
      });
    }
  }
}
