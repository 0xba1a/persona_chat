// js/memory/embeddings.js

let pipeline = null;

/**
 * Lazily initialize the Transformers.js embedding pipeline.
 * @returns {Promise<Function>}
 */
export async function getEmbeddingPipeline() {
  if (pipeline) return pipeline;

  const { pipeline: createPipeline } = await import('@xenova/transformers');
  pipeline = await createPipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2');
  return pipeline;
}

/**
 * Reset the cached pipeline (for testing).
 */
export function resetPipeline() {
  pipeline = null;
}

/**
 * Generate and store an embedding for a message.
 * Skips if an embedding already exists for this message ID.
 */
export async function generateEmbedding(dataStore, { messageId, content, senderName, timestamp }) {
  if (await dataStore.embeddings.exists(messageId)) return;

  const embed = await getEmbeddingPipeline();
  const output = await embed(content, { pooling: 'mean', normalize: true });
  const vector = new Float32Array(output.data).buffer;

  await dataStore.embeddings.save({
    messageId,
    vector,
    content,
    senderName,
    timestamp,
  });
}

/**
 * Compute cosine similarity between two vectors stored as ArrayBuffers.
 * @param {ArrayBuffer} a
 * @param {ArrayBuffer} b
 * @returns {number} Similarity score (-1 to +1)
 */
export function cosineSimilarity(a, b) {
  const vecA = new Float32Array(a);
  const vecB = new Float32Array(b);
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dot += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
