// js/agents/agent-pipeline.js

/**
 * Compute the engagement score — determines if the character should respond.
 */
export function computeEngageScore({
  responseProbability,
  baseRate,
  interestTopics,
  disinterestTopics,
  affinityScore,
  affinityInfluence,
  messageContent,
}) {
  const lowerContent = messageContent.toLowerCase();
  const topicRelevance = computeTopicRelevance(lowerContent, interestTopics, disinterestTopics);
  const coreScore = responseProbability * baseRate * topicRelevance;
  const affinityBonus = affinityScore * affinityInfluence;
  const jitter = (Math.random() - 0.5) * 0.2;
  return coreScore + affinityBonus + jitter;
}

/**
 * Compute topic relevance multiplier.
 * @returns {number} 0.5 to 1.5
 */
function computeTopicRelevance(content, interestTopics, disinterestTopics) {
  let relevance = 1.0;
  const interestHits = interestTopics.filter(t => content.includes(t)).length;
  const disinterestHits = disinterestTopics.filter(t => content.includes(t)).length;
  relevance += interestHits * 0.15;
  relevance -= disinterestHits * 0.15;
  return Math.max(0.5, Math.min(1.5, relevance));
}

/**
 * Build the LLM message array for a character's response generation.
 */
export function buildPrompt({
  config, userProfile, senderName, content,
  recentHistory, facts, affinities, ragContext,
  modelContextWindow,
}) {
  // ── Build system prompt sections ──
  let systemContent = config.systemPrompt;

  // Section 2: User profile context
  systemContent += `\n\nContext about the group chat member "${userProfile.name}":
- Age: ${userProfile.age}
- Sex: ${userProfile.sex}`;

  // Section 3: Facts this character remembers
  const factsByMember = groupFactsByMember(facts);
  if (Object.keys(factsByMember).length > 0) {
    systemContent += '\n\nHere\'s what you remember about the people in this chat:';
    for (const [member, memberFacts] of Object.entries(factsByMember)) {
      systemContent += `\n\nAbout ${member}:`;
      for (const fact of memberFacts) {
        systemContent += `\n- ${fact.key}: ${fact.value}`;
      }
    }
  }

  // Section 4: Affinity / feelings
  if (affinities.length > 0) {
    systemContent += '\n\nYour current feelings about people in this chat:';
    for (const aff of affinities) {
      const label = affinityToLabel(aff.affinity);
      systemContent += `\n- ${aff.aboutMember}: ${label} (${aff.affinity.toFixed(2)})`;
    }
  }

  // Section 5: RAG context
  if (ragContext.length > 0) {
    systemContent += '\n\nRelevant past conversations you recall:';
    for (const msg of ragContext) {
      systemContent += `\n- ${msg.senderName}: "${msg.content}"`;
    }
  }

  // Section 6: Response instruction
  systemContent += `\n\nRespond as ${config.name} in the group chat. Stay in character. If you decide to respond, write ONLY your message text — no name prefix, no quotes. If you have nothing to say, respond with exactly "[SILENT]".`;

  // ── Build message array ──
  const messages = [{ role: 'system', content: systemContent }];

  const historyBudget = estimateHistoryBudget(
    systemContent, modelContextWindow, config.generationSettings.maxTokens
  );
  const trimmedHistory = recentHistory.slice(-historyBudget);

  for (const msg of trimmedHistory) {
    const role = msg.senderName === config.name ? 'assistant' : 'user';
    const prefix = role === 'user' ? `${msg.senderName}: ` : '';
    messages.push({ role, content: `${prefix}${msg.content}` });
  }

  // Add current message
  messages.push({ role: 'user', content: `${senderName}: ${content}` });

  return messages;
}

function groupFactsByMember(facts) {
  const grouped = {};
  for (const fact of facts) {
    if (!grouped[fact.aboutMember]) grouped[fact.aboutMember] = [];
    grouped[fact.aboutMember].push(fact);
  }
  return grouped;
}

export function affinityToLabel(score) {
  if (score >= 0.7) return 'very fond';
  if (score >= 0.3) return 'quite fond';
  if (score >= 0.1) return 'mildly positive';
  if (score >= -0.1) return 'neutral';
  if (score >= -0.3) return 'mildly annoyed';
  if (score >= -0.7) return 'dislike';
  return 'strongly dislike';
}

function estimateHistoryBudget(systemPrompt, contextWindow, maxResponseTokens) {
  const CHARS_PER_TOKEN = 4;
  const systemTokens = Math.ceil(systemPrompt.length / CHARS_PER_TOKEN);
  const availableTokens = contextWindow - systemTokens - maxResponseTokens - 50;
  const tokensPerMessage = 50;
  return Math.max(3, Math.floor(availableTokens / tokensPerMessage));
}
