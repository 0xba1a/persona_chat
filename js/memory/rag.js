// js/memory/rag.js
import { cosineSimilarity, getEmbeddingPipeline } from './embeddings.js';

/**
 * Retrieve the most relevant past messages for a character, given a query.
 *
 * @param {string}   queryText   - The incoming message to find context for
 * @param {string}   characterId - Which character is doing the retrieval
 * @param {DataStore} dataStore
 * @param {Object}   options
 * @param {number}   options.topK       - Number of results (default: 5)
 * @param {AffinityRecord[]} options.affinities - Character's affinities toward all members
 * @returns {Promise<{content: string, senderName: string, score: number}[]>}
 */
export async function retrieveRelevant(queryText, characterId, dataStore, options = {}) {
  const { topK = 5, affinities = [] } = options;

  const affinityMap = {};
  for (const aff of affinities) {
    affinityMap[aff.aboutMember] = aff.affinity;
  }

  const embedPipeline = await getEmbeddingPipeline();
  const queryOutput = await embedPipeline(queryText, { pooling: 'mean', normalize: true });
  const queryVector = new Float32Array(queryOutput.data).buffer;

  const allEmbeddings = await dataStore.embeddings.getAll();
  if (allEmbeddings.length === 0) return [];

  const scored = allEmbeddings.map(emb => {
    const similarity = cosineSimilarity(queryVector, emb.vector);
    const senderAffinity = affinityMap[emb.senderName] ?? 0;
    const affinityWeight = 1.0 + (senderAffinity * 0.3);

    return {
      content: emb.content,
      senderName: emb.senderName,
      score: similarity * affinityWeight,
      timestamp: emb.timestamp,
    };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}
