import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import Database from 'better-sqlite3';
import ts from 'typescript';

const require = createRequire(import.meta.url);

const localServerSource = readFileSync(new URL('../src/main/localServer.ts', import.meta.url), 'utf8');
const localServerOutput = ts.transpileModule(localServerSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;

const apiSource = readFileSync(new URL('../src/renderer/src/services/api.ts', import.meta.url), 'utf8');
const apiOutput = ts.transpileModule(apiSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;

const readerSource = readFileSync(new URL('../src/renderer/src/pages/BookReader.tsx', import.meta.url), 'utf8');
const readerOutput = ts.transpileModule(readerSource, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX,
    esModuleInterop: true,
  },
}).outputText;

function createHarness(db) {
  let requestHandler;
  const http = {
    createServer(handler) {
      requestHandler = handler;
      return {
        listen(_port, _host, callback) {
          callback();
        },
        address: () => ({ port: 4321 }),
        on: () => {},
      };
    },
  };

  const modules = {
    http,
    './db': { getDb: () => db, getUploadsDir: () => '/synthetic/uploads' },
    './ingestion': { extractBookMetadata: async () => ({}), processBookJob: async () => {} },
    './agent': { streamChatAgent: async () => {} },
    './chapterSummaries': { getCachedChapterSummaries: () => [] },
    './research': {
      streamDeepResearch: async () => {},
      clarifyResearchQuery: async () => ({ needsClarification: false, questions: [] }),
    },
    './search': { searchLibrary: () => ({}), getPassageByProgress: () => ({ chunks: [] }) },
    './embeddings': { embedQuery: async () => [] },
    './mcpServer': {
      getMcpStatus: () => ({ enabled: false, running: false, port: 0 }),
      saveMcpConfig: () => ({ enabled: false, port: 0 }),
      startMcpServer: async () => ({}),
      stopMcpServer: async () => ({}),
    },
    './lanSync': {
      getLanSyncStatus: () => ({ enabled: false, running: false, port: 43116, devices: [] }),
      saveLanSyncConfig: () => ({ enabled: false, port: 43116, devices: [] }),
      startLanSyncServer: async () => ({}),
      stopLanSyncServer: async () => ({}),
      rotatePairingCode: () => '123456',
      revokePairedDevice: () => ({ enabled: false, running: false, port: 43116, devices: [] }),
    },
  };

  const context = {
    exports: {},
    require(name) {
      if (Object.hasOwn(modules, name)) return modules[name];
      return require(name);
    },
    Buffer,
    URL,
    setImmediate,
    setInterval,
    clearInterval,
    console: { log() {}, warn() {}, error() {} },
  };
  vm.runInNewContext(localServerOutput, context);

  async function dispatch(method, path) {
    const request = { method, url: path, headers: {} };
    const response = {
      status: 0,
      body: '',
      writeHead(status) {
        this.status = status;
      },
      end(body = '') {
        this.body = body;
      },
    };
    await requestHandler(request, response);
    return {
      ...response,
      ok: response.status >= 200 && response.status < 300,
      json: async () => JSON.parse(response.body || 'null'),
    };
  }

  const apiContext = {
    exports: {},
    require(name) {
      assert.equal(name, '@/stores/kratosAuthStore');
      return { fetchWithAuth: (endpoint, options = {}) => dispatch(options.method || 'GET', endpoint) };
    },
  };
  vm.runInNewContext(apiOutput, apiContext);

  return { api: apiContext.exports, startLocalServer: context.exports.startLocalServer };
}

function loadBookReader(calls, onDone) {
  const modules = {
    'react-router-dom': {
      useParams: () => ({ bookId: 'opened-book' }),
      useNavigate: () => () => {},
      useLocation: () => ({ pathname: '/book/opened-book' }),
      Navigate: () => null,
    },
    react: {
      useEffect: (effect) => effect(),
      useState: (initial) => [initial, () => {}],
      useMemo: (callback) => callback(),
      useCallback: (callback) => callback,
      useRef: (initial) => ({ current: initial }),
    },
    'react/jsx-runtime': { jsx: () => null, jsxs: () => null, Fragment: Symbol('Fragment') },
    '@/components/EpubReader': { default: () => null },
    '@/components/PdfReader': { default: () => null },
    '@/services/api': {
      fetchBook: async () => {
        calls.push('fetchBook');
        return { file_type: 'epub' };
      },
      fetchBooks: async () => {
        calls.push('fetchBooks');
        onDone();
        return { books: [] };
      },
      markBookOpened: async (bookId) => {
        calls.push(`markBookOpened:${bookId}`);
      },
      fetchBookStats: async () => ({ estimated_minutes_left: null, is_personalized: false }),
      recordReadingSession: async () => {},
    },
    '@/stores/bookStore': { useBookStore: (select) => select({ setCurrentBook() {} }) },
    '@/lib/bookCache': {
      downloadBook: async () => {
        calls.push('downloadBook');
        return new ArrayBuffer(0);
      },
    },
    '@/utils/storage': { updateLastOpened() {} },
  };
  const context = {
    exports: {},
    require(name) {
      assert.ok(Object.hasOwn(modules, name), `unexpected BookReader import: ${name}`);
      return modules[name];
    },
    console: { warn() {}, error() {} },
  };
  vm.runInNewContext(readerOutput, context);
  return context.exports.BookReader;
}

function createSyntheticLibrary() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE books (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      author TEXT NOT NULL,
      isbn TEXT NOT NULL,
      cover_image_url TEXT NOT NULL,
      file_url TEXT NOT NULL,
      file_type TEXT NOT NULL,
      toc_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_opened_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  const sameSecond = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const insertBook = db.prepare(`
    INSERT INTO books VALUES (?, ?, 'Synthetic author', '', 'synthetic-cover.jpg', ?, 'epub', '[]', '2000-01-01', ?, '2000-01-01')
  `);
  insertBook.run('older-book', 'Older book', '/synthetic/older.epub', sameSecond);
  insertBook.run('opened-book', 'Opened book', '/synthetic/opened.epub', sameSecond);
  insertBook.run('stale-book', 'Stale book', '/synthetic/stale.epub', '2000-01-01 00:00:00');
  return db;
}

test('opening a book persists its timestamp and puts it first in Recent', async (t) => {
  const db = createSyntheticLibrary();
  t.after(() => db.close());
  const harness = createHarness(db);
  await harness.startLocalServer();

  const before = db.prepare('SELECT last_opened_at FROM books WHERE id = ?').get('opened-book').last_opened_at;
  await harness.api.markBookOpened('opened-book');

  const after = db.prepare('SELECT last_opened_at FROM books WHERE id = ?').get('opened-book').last_opened_at;
  assert.notEqual(after, before, 'opening should persist a fresh last_opened_at value');

  const response = await harness.api.fetchBooks();
  assert.equal(response.books[0].id, 'opened-book', 'the opened book should sort first in the library response');

  const recentBooks = response.books.filter(
    (book) => new Date(book.last_opened_at).getTime() > Date.now() - 7 * 24 * 60 * 60 * 1000
  );
  assert.equal(recentBooks[0].id, 'opened-book', 'the opened book should be the first item in Recent');
  assert.equal(recentBooks.some((book) => book.id === 'stale-book'), false);
});

test('markBookOpened reports a missing book instead of silently succeeding', async (t) => {
  const db = createSyntheticLibrary();
  t.after(() => db.close());
  const harness = createHarness(db);
  await harness.startLocalServer();

  await assert.rejects(harness.api.markBookOpened('missing-book'), /Failed to mark book as opened/);
});

test('BookReader marks the book opened after its file loads', async () => {
  const calls = [];
  let resolveDone;
  const done = new Promise((resolve) => {
    resolveDone = resolve;
  });
  const BookReader = loadBookReader(calls, resolveDone);

  BookReader();
  await done;

  assert.deepEqual(calls, ['fetchBook', 'downloadBook', 'markBookOpened:opened-book', 'fetchBooks']);
});
