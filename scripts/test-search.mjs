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
