import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);

const source = readFileSync(new URL('../src/main/agent.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
});

function loadAgentHelpers() {
  const stubs = {
    openai: class FakeOpenAI {},
    './db': { getDb: () => ({}) },
    './embeddings': { embedQuery: async () => new Float32Array() },
    './chapterSummaries': {
      getCachedChapterSummaries: () => [],
      getOrCreateChapterSummary: async () => null,
    },
    './search': {
      hybridSearch: () => [],
      searchExactText: () => [],
      searchLibrary: () => ({ chunks: [], annotations: [], notes: [] }),
      getChapterChunks: () => ({ matchedChapter: null, totalChunks: 0, startChunkId: 0, endChunkId: 0, chunks: [] }),
      getChunksByRange: () => ({ totalBookChunks: 0, chunks: [] }),
      getPassageByProgress: () => ({ matchedChunkId: 0, totalBookChunks: 0, chunks: [] }),
      getEnrichedTOC: () => [],
    },
  };
  const context = {
    exports: {},
    require(name) {
      if (Object.hasOwn(stubs, name)) return stubs[name];
      return require(name);
    },
    console,
  };
  vm.runInNewContext(outputText, context);
  return context.exports;
}

test('parseToolArguments repairs fenced and trailing-comma JSON and flags broken payloads', () => {
  const { parseToolArguments, buildToolCallSignature } = loadAgentHelpers();

  const fenced = parseToolArguments('```json\n{"query": "Tom West", "top_k": 5,}\n```');
  assert.equal(fenced.error, undefined);
  assert.deepEqual({ ...fenced.args }, { query: 'Tom West', top_k: 5 });

  const withProse = parseToolArguments('Calling search: {"book_id": "b1", "chapter_name": "Ch 2"}');
  assert.equal(withProse.error, undefined);
  assert.deepEqual({ ...withProse.args }, { book_id: 'b1', chapter_name: 'Ch 2' });

  const invalid = parseToolArguments('{query: unquoted}');
  assert.ok(invalid.error && invalid.error.includes('Invalid JSON'));

  // Signature normalization ignores key order, trailing whitespace, and empty optional fields
  assert.equal(
    buildToolCallSignature('search_book_content', { query: 'Eagle ', book_id: 'b1', chapter_name: null }),
    buildToolCallSignature('search_book_content', { book_id: 'b1', query: 'Eagle' })
  );
});

test('selectAndOrderContextChunks prioritizes search/multi-hit evidence over bulk range dumps and restores reading order', () => {
  const { selectAndOrderContextChunks } = loadAgentHelpers();

  const mkChunk = (bookId, chunkId, score) => ({
    id: `${bookId}_chunk_${chunkId}`,
    chunk_id: chunkId,
    chapter_name: 'Ch 1',
    text: `Chunk ${chunkId}`,
    score,
    metadata_json: JSON.stringify({ book_id: bookId, chunk_id: chunkId }),
  });

  // Bulk range chunks have raw placeholder score 1.0, while semantic search hits have cosine ~0.62–0.70
  const entries = [
    { chunk: mkChunk('b1', 30, 1.0), hitCount: 1, sourceKind: 'range', bookOrder: 0 },
    { chunk: mkChunk('b1', 15, 0.66), hitCount: 1, sourceKind: 'search', bookOrder: 0 },
    { chunk: mkChunk('b1', 4, 0.84), hitCount: 1, sourceKind: 'exact', bookOrder: 0 },
    { chunk: mkChunk('b1', 14, 1.0), hitCount: 1, sourceKind: 'range', bookOrder: 0 },
  ];

  const top2 = selectAndOrderContextChunks(entries, 2);
  assert.deepEqual(
    Array.from(top2, (c) => c.chunk_id),
    [4, 15],
    'single-hit semantic search and exact matches beat unconfirmed range chunks and sort in chronological chunk_id order'
  );
});
