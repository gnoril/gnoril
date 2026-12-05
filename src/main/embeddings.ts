import { getModelsDir } from './db';

const MODEL_ID = 'Xenova/jina-embeddings-v2-small-en';
let extractorPromise: Promise<any> | null = null;

async function getExtractor() {
  if (!extractorPromise) {
    extractorPromise = (async () => {
      const { pipeline, env } = await import('@huggingface/transformers');
      env.cacheDir = getModelsDir();
      env.allowLocalModels = true;
      return pipeline('feature-extraction', MODEL_ID, { dtype: 'q8' });
    })();
  }
  return extractorPromise;
}

export async function embedQuery(text: string): Promise<Float32Array> {
  const extractor = await getExtractor();
  const output = await extractor(text, { pooling: 'mean', normalize: true });
  return new Float32Array(output.data as Float32Array);
}

export async function embedBatch(
  texts: string[],
  batchSize = 8,
  onProgress?: (done: number, total: number) => void
): Promise<Float32Array[]> {
  const extractor = await getExtractor();
  const results: Float32Array[] = [];

  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    for (const item of batch) {
      const output = await extractor(item, { pooling: 'mean', normalize: true });
      results.push(new Float32Array(output.data as Float32Array));
    }
    if (onProgress) {
      onProgress(Math.min(i + batch.length, texts.length), texts.length);
    }
    // Yield to event loop so Electron UI stays completely responsive
    await new Promise((r) => setImmediate(r));
  }

  return results;
}
