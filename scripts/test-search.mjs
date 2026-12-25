import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import Database from 'better-sqlite3';
import ts from 'typescript';

const source = readFileSync(new URL('../src/main/search.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});

function loadSearch(db) {
  const context = {
    exports: {},
    require(name) {
      assert.equal(name, './db');
      return { getDb: () => db };
    },
  };
  vm.runInNewContext(outputText, context);
  return context.exports;
}

test('hybrid searches retrieve keywords without help from embeddings', async (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE books (id, title, author);
    CREATE TABLE chunks (id, book_id, chunk_id, chapter_name, text, coordinates_json, embedding);
    CREATE VIRTUAL TABLE chunks_fts USING fts5(book_id UNINDEXED, chunk_id UNINDEXED, chapter_name, text);
    INSERT INTO books VALUES ('book', 'Stories', 'Author');
    INSERT INTO chunks VALUES
      (1, 'book', 1, '', 'lighthouse', '{}', NULL),
      (2, 'book', 2, '', 'naïve café', '{}', NULL),
      (3, 'book', 3, '', '月光', '{}', NULL),
      (4, 'book', 4, '', 'Москва', '{}', NULL),
      (5, 'book', 5, '', 'القمر', '{}', NULL);
    INSERT INTO chunks_fts SELECT book_id, chunk_id, chapter_name, text FROM chunks;
  `);
  const { hybridSearch, searchLibrary } = loadSearch(db);
  for (const [queryText, expected] of [
    ['lighthouse', [1]],
    ['café', [2]],
    ['nai\u0308ve', [2]],
    ['月光', [3]],
    ['Москва', [4]],
    ['القمر', [5]],
    ['"月光" OR lighthouse*', [1, 3]],
    ['():"*', []],
  ]) {
    await t.test(queryText, () => {
      const book = hybridSearch({ bookId: 'book', queryText, queryVector: new Float32Array() });
      const library = searchLibrary({ queryText, includeNotes: false, includeAnnotations: false });
      assert.deepEqual(Array.from(book, (hit) => hit.chunk_id).sort(), expected);
      assert.deepEqual(Array.from(library.chunks, (hit) => hit.chunk_id).sort(), expected);
    });
  }
});

test('stopword filtering preserves mid-sentence entities and searchLibrary enforces maxChunkIdByBook', (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE books (id, title, author);
    CREATE TABLE chunks (id, book_id, chunk_id, chapter_name, text, coordinates_json, embedding);
    CREATE VIRTUAL TABLE chunks_fts USING fts5(book_id UNINDEXED, chunk_id UNINDEXED, chapter_name, text);
    INSERT INTO books VALUES ('soul', 'The Soul of a New Machine', 'Tracy Kidder');
    INSERT INTO chunks VALUES
      (1, 'soul', 1, 'Ch 1', 'Tom West studied the microcode design carefully.', '{}', NULL),
      (2, 'soul', 2, 'Ch 2', 'Ed de Castro founded Data General in Hudson.', '{}', NULL),
      (3, 'soul', 12, 'Ch 9', 'Later spoiler: Eagle shipped on time to customers.', '{}', NULL);
    INSERT INTO chunks_fts SELECT book_id, chunk_id, chapter_name, text FROM chunks;
  `);

  const { keywordTokens, searchLibrary } = loadSearch(db);
  const tokens = keywordTokens('What was the conflict between the engineers and how did Ed de Castro respond in chapter nine?');
  assert.ok(tokens.includes('Ed'), 'preserves capitalized entity Ed');
  assert.ok(tokens.includes('Castro'), 'preserves capitalized entity Castro');
  assert.ok(!tokens.map((x) => x.toLowerCase()).includes('what'), 'filters English stopword what');
  assert.ok(!tokens.map((x) => x.toLowerCase()).includes('between'), 'filters English stopword between');

  // All-stopword quote fallback ("to be or not to be") still produces tokens
  const stopOnly = keywordTokens('to be or not to be');
  assert.ok(stopOnly.length > 0, 'falls back to raw tokens when query is all stopwords');

  // Spoiler ceiling on cross-book searchLibrary
  const unrestricted = searchLibrary({
    queryText: 'Castro Eagle',
    includeAnnotations: false,
    includeNotes: false,
  });
  assert.deepEqual(
    Array.from(unrestricted.chunks, (c) => c.chunk_id).sort((a, b) => a - b),
    [2, 12]
  );

  const spoilerSafe = searchLibrary({
    queryText: 'Castro Eagle',
    maxChunkIdByBook: { soul: 5 },
    includeAnnotations: false,
    includeNotes: false,
  });
  assert.deepEqual(
    Array.from(spoilerSafe.chunks, (c) => c.chunk_id),
    [2]
  );
});
