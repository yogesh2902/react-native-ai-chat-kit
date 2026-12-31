/** Turns text into vectors, so passages can be found by meaning. Claude has no embeddings API; use one of these next to it. */
export type Embedder = {
  /** One vector per text, in order. `kind`: what the texts are, which some models treat differently. */
  embed(texts: string[], kind: 'document' | 'query'): Promise<number[][]>;
  /** Length of the vectors. */
  dimensions: number;
};

export type EmbedderOptions = {
  provider: 'openai' | 'gemini';
  apiKey: string;
  /** Default: `text-embedding-3-small` or `gemini-embedding-2`. */
  model?: string;
  /** Default 1536. Changing it (or the model) means adding every document again. */
  dimensions?: number;
  baseUrl?: string;
  fetch?: typeof fetch;
};

const BATCH = 64;

export function createEmbedder(options: EmbedderOptions): Embedder {
  const { provider, apiKey } = options;
  if (provider !== 'openai' && provider !== 'gemini') throw new Error('Embeddings need provider "openai" or "gemini".');
  if (!apiKey) throw new Error('Embeddings need an apiKey.');
  const dimensions = options.dimensions ?? 1536;
  const model = options.model ?? (provider === 'openai' ? 'text-embedding-3-small' : 'gemini-embedding-2');
  const base = (options.baseUrl ?? (provider === 'openai' ? 'https://api.openai.com/v1' : 'https://generativelanguage.googleapis.com/v1beta')).replace(/\/+$/, '');

  const post = async (url: string, headers: Record<string, string>, body: unknown): Promise<any> => {
    const res = await (options.fetch ?? fetch)(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`Embeddings failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
    return res.json();
  };
  const batch = async (texts: string[], kind: 'document' | 'query'): Promise<unknown[]> => {
    if (provider === 'openai') {
      const out = await post(`${base}/embeddings`, { Authorization: `Bearer ${apiKey}` }, { model, input: texts, dimensions });
      return ((out?.data ?? []) as { index: number; embedding: unknown }[]).sort((a, b) => a.index - b.index).map((d) => d.embedding);
    }
    // gemini-embedding-2 takes the task as part of the text; the older model has a field for it.
    const inText = /embedding-2/.test(model);
    const out = await post(`${base}/models/${model}:batchEmbedContents`, { 'x-goog-api-key': apiKey }, {
      requests: texts.map((text) => ({
        model: `models/${model}`,
        content: { parts: [{ text: !inText ? text : kind === 'query' ? `task: search result | query: ${text}` : `title: none | text: ${text}` }] },
        output_dimensionality: dimensions,
        ...(inText ? {} : { taskType: kind === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT' }),
      })),
    });
    return ((out?.embeddings ?? []) as { values: unknown }[]).map((e) => e.values);
  };

  return {
    dimensions,
    async embed(texts, kind) {
      const vectors: number[][] = [];
      for (let i = 0; i < texts.length; i += BATCH) {
        const part = texts.slice(i, i + BATCH);
        const got = await batch(part, kind);
        if (got.length !== part.length || !got.every((v) => Array.isArray(v) && v.length === dimensions)) {
          throw new Error(`Embeddings: expected ${part.length} vectors of ${dimensions} numbers from ${model}.`);
        }
        vectors.push(...(got as number[][]));
      }
      return vectors;
    },
  };
}
