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
  batchSize = 16,
  onProgress?: (done: number, total: number) => void
): Promise<Float32Array[]> {
  if (texts.length === 0) return [];
  const extractor = await getExtractor();
  const results: Float32Array[] = [];

  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    try {
      // True batched inference: pass the whole array to the pipeline at once
      const output = await extractor(batch, { pooling: 'mean', normalize: true });
      const data = output.data as Float32Array;
      const dims = Array.isArray(output.dims) ? output.dims : [];
      const dim = dims.length >= 2 ? dims[dims.length - 1] : Math.floor(data.length / batch.length);
      for (let j = 0; j < batch.length; j++) {
        results.push(new Float32Array(data.subarray(j * dim, (j + 1) * dim)));
      }
    } catch {
      // Graceful fallback to sequential inference if a batch shape fails
      for (const item of batch) {
        const output = await extractor(item, { pooling: 'mean', normalize: true });
        results.push(new Float32Array(output.data as Float32Array));
      }
    }
    if (onProgress) {
      onProgress(Math.min(i + batch.length, texts.length), texts.length);
    }
    // Yield to event loop so Electron UI stays completely responsive
    await new Promise((r) => setImmediate(r));
  }

  return results;
}
