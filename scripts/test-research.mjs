import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import Database from 'better-sqlite3';
import ts from 'typescript';

const require = createRequire(import.meta.url);

const researchSource = readFileSync(new URL('../src/main/research.ts', import.meta.url), 'utf8');
const researchOutput = ts.transpileModule(researchSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;

const agentSource = readFileSync(new URL('../src/main/agent.ts', import.meta.url), 'utf8');
const agentOutput = ts.transpileModule(agentSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;

const searchSource = readFileSync(new URL('../src/main/search.ts', import.meta.url), 'utf8');
const searchOutput = ts.transpileModule(searchSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;

function loadResearchModule({ db, fakeOpenAI }) {
  const searchCtx = {
    exports: {},
    require(name) {
      assert.equal(name, './db');
      return { getDb: () => db, bufferToFloat32: () => new Float32Array() };
    },
  };
  vm.runInNewContext(searchOutput, searchCtx);

  const agentStubs = {
    openai: fakeOpenAI,
    './db': { getDb: () => db },
    './embeddings': { embedQuery: async () => new Float32Array() },
    './chapterSummaries': { getCachedChapterSummaries: () => [], getOrCreateChapterSummary: async () => null },
    './search': searchCtx.exports,
  };
  const agentCtx = {
    exports: {},
    require(name) {
      if (Object.hasOwn(agentStubs, name)) return agentStubs[name];
      return require(name);
    },
    console,
  };
  vm.runInNewContext(agentOutput, agentCtx);

  const researchStubs = {
    openai: fakeOpenAI,
    './agent': {
      ...agentCtx.exports,
      getLLMConfig: () => ({ baseUrl: 'https://api.example.com/v1', apiKey: 'test-key', model: 'test-model' }),
    },
    './chapterSummaries': { getCachedChapterSummaries: () => [], getOrCreateChapterSummary: async () => null },
    './db': { getDb: () => db },
    './embeddings': { embedQuery: async () => new Float32Array() },
    './search': searchCtx.exports,
  };

  const researchCtx = {
    exports: {},
    require(name) {
      if (Object.hasOwn(researchStubs, name)) return researchStubs[name];
      return require(name);
    },
    setTimeout,
    clearTimeout,
    console,
  };
  vm.runInNewContext(researchOutput, researchCtx);
  return researchCtx.exports;
}

test('citation extraction, local-to-global remapping, and adaptive concurrency helpers work accurately', () => {
  const db = new Database(':memory:');
  const {
    extractCitedLocalIndices,
    remapLocalCitations,
    detectSubAgentConcurrency,
    runWithConcurrency,
    verifyBriefCitations,
  } = loadResearchModule({
    db,
    fakeOpenAI: class {},
  });
  db.close();

  assert.deepEqual(
    Array.from(extractCitedLocalIndices('West led Eagle [P3] after meeting Castro P1 and P4–P5 plus [P99].', 5)),
    [1, 3, 4, 5]
  );

  const map = new Map([
    [1, 4],
    [3, 7],
  ]);
  assert.equal(
    remapLocalCitations('West led Eagle [P3] after meeting Castro P1 and [P5].', map),
    'West led Eagle [7] after meeting Castro [4] and (uncited passage).'
  );

  assert.equal(detectSubAgentConcurrency('http://localhost:11434/v1'), 1);
  assert.equal(detectSubAgentConcurrency('http://127.0.0.1:8080/v1'), 1);
  assert.equal(detectSubAgentConcurrency('https://api.groq.com/openai/v1'), 2);

  const check = verifyBriefCitations('Summary [1] and [2], invalid [9].', 3);
  assert.equal(check.valid, 2);
  assert.deepEqual(Array.from(check.invalid), [9]);
  assert.equal(typeof runWithConcurrency, 'function');
});

test('streamDeepResearch executes multi-turn sub-agent tools, curates cited chunks, and remaps [Pk] to global [n]', async (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE books (id, title, author, file_type, toc_json, last_opened_at);
    CREATE TABLE reading_progress (book_id, current_cfi, progress_percent);
    CREATE TABLE chunks (id, book_id, chunk_id, chapter_name, text, coordinates_json, embedding);
    CREATE VIRTUAL TABLE chunks_fts USING fts5(book_id UNINDEXED, chunk_id UNINDEXED, chapter_name, text);
    CREATE TABLE annotations (id, book_id, type, color, chapter_title, text, note, created_at, embedding);
    CREATE TABLE notes (id, book_id, title, content, updated_at);

    INSERT INTO books VALUES ('b1', 'The Soul of a New Machine', 'Tracy Kidder', 'epub', '[]', '2026-01-01');
    INSERT INTO chunks VALUES
      ('c1', 'b1', 1, 'Ch 1', 'Noise passage about cafeteria coffee.', '{"epub_cfi_start":"epubcfi(/6/2!/4/2)"}', NULL),
      ('c2', 'b1', 2, 'Ch 1', 'Tom West quietly assembled the Eclipse team.', '{"epub_cfi_start":"epubcfi(/6/4!/4/2)"}', NULL),
      ('c3', 'b1', 3, 'Ch 1', 'They codenamed the 32-bit machine Eagle.', '{"epub_cfi_start":"epubcfi(/6/4!/4/6)"}', NULL);
    INSERT INTO chunks_fts SELECT book_id, chunk_id, chapter_name, text FROM chunks;
  `);

  let subToolTurn = 0;
  class FakeOpenAI {
    constructor() {
      this.chat = {
        completions: {
          create: async (opts) => {
            const sys = String(opts.messages?.[0]?.content || '');
            // Stage 1: Planner
            if (sys.includes('book research planner')) {
              return {
                choices: [
                  {
                    message: {
                      content: JSON.stringify({
                        sub_tasks: [{ question: 'How did Tom West form the Eagle project?', target_book_ids: ['b1'] }],
                      }),
                    },
                  },
                ],
              };
            }
            // Stage 2: Sub-agent tool loop
            if (opts.tools) {
              subToolTurn += 1;
              if (subToolTurn === 1) {
                return {
                  choices: [
                    {
                      message: {
                        content: '',
                        tool_calls: [
                          {
                            id: 'tc1',
                            type: 'function',
                            function: {
                              name: 'search_book_content',
                              arguments: JSON.stringify({ book_id: 'b1', query: 'Tom West Eclipse' }),
                            },
                          },
                        ],
                      },
                    },
                  ],
                };
              }
              if (subToolTurn === 2) {
                return {
                  choices: [
                    {
                      message: {
                        content: '',
                        tool_calls: [
                          {
                            id: 'tc2',
                            type: 'function',
                            function: {
                              name: 'get_chunks_by_range',
                              arguments: JSON.stringify({ book_id: 'b1', start_chunk_id: 1, end_chunk_id: 3 }),
                            },
                          },
                        ],
                      },
                    },
                  ],
                };
              }
              return { choices: [{ message: { content: 'READY' } }] };
            }
            // Stage 2: Sub-agent synthesis (cites ONLY [P2] and [P3], omitting noise [P1])
            if (sys.includes('focused research sub-agent')) {
              return {
                choices: [
                  {
                    message: {
                      content: 'Tom West assembled the Eclipse team [P2] and codenamed the 32-bit machine Eagle [P3].',
                    },
                  },
                ],
              };
            }
            // Stage 2b: Gap checker
            if (sys.includes('evidence gaps')) {
              return { choices: [{ message: { content: '{"follow_ups": []}' } }] };
            }
            // Stage 3: Streaming brief
            if (opts.stream) {
              return (async function* () {
                yield { choices: [{ delta: { content: 'Tom West formed Eagle [1] [2].' } }] };
              })();
            }
            return { choices: [{ message: { content: '' } }] };
          },
        },
      };
    }
  }

  const { streamDeepResearch } = loadResearchModule({ db, fakeOpenAI: FakeOpenAI });
  const events = [];
  await streamDeepResearch({
    query: 'How did Eagle start?',
    onEvent: (evt) => events.push(evt),
  });

  const stepEvents = events.filter((e) => e.type === 'sub_task_step');
  assert.equal(stepEvents.length, 2, 'emits live tool step events for both search and range expansion');

  const refEvent = events.find((e) => e.type === 'references');
  assert.ok(refEvent, 'emits curated references');
  assert.deepEqual(
    Array.from(refEvent.references, (r) => r.chunk_id),
    [2, 3],
    'curates ONLY cited chunks (2 and 3) and drops uncited noise chunk 1'
  );

  const doneTask = events.find((e) => e.type === 'sub_task_done');
  assert.equal(
    doneTask.finding,
    'Tom West assembled the Eclipse team [1] and codenamed the 32-bit machine Eagle [2].',
    'remaps local [P2]/[P3] to global [1]/[2] before synthesis'
  );

  const checkEvt = events.find((e) => e.type === 'citation_check');
  assert.equal(checkEvt.valid_citations, 2);
  assert.deepEqual(Array.from(checkEvt.invalid_citations), []);
});

test('applyBriefPatches applies multi-hunk replace/insert_after/delete bottom-up without line drift (#134)', () => {
  const db = new Database(':memory:');
  const { applyBriefPatches } = loadResearchModule({ db, fakeOpenAI: class {} });
  db.close();

  const initial = [
    '# Executive Summary',
    'Original summary line [1].',
    '',
    '## Key Findings',
    '- Point A [1]',
    '- Old Point B [2]',
    '- Draft note to remove',
  ].join('\n');

  const res = applyBriefPatches(initial, [
    { op: 'insert_after', after_line: 2, content: 'Expanded nuance on microcode [3].' },
    { op: 'replace', start_line: 6, end_line: 6, content: '- Updated Point B with quote [2] [3]' },
    { op: 'delete', start_line: 7, end_line: 7 },
  ]);

  assert.equal(res.appliedCount, 3);
  assert.equal(
    res.patchedBrief,
    [
      '# Executive Summary',
      'Original summary line [1].',
      'Expanded nuance on microcode [3].',
      '',
      '## Key Findings',
      '- Point A [1]',
      '- Updated Point B with quote [2] [3]',
    ].join('\n')
  );
  assert.equal(res.diffHunks.length, 3);
});

test('clarifyResearchQuery validates structured questions with Zod (#85)', async (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE books (id, title, author, file_type, toc_json, last_opened_at);
    CREATE TABLE reading_progress (book_id, current_cfi, progress_percent);
    CREATE TABLE chunks (id, book_id, chunk_id, chapter_name, text, coordinates_json, embedding);
    INSERT INTO books VALUES
      ('b1', 'The Soul of a New Machine', 'Tracy Kidder', 'epub', '[]', '2026-01-01'),
      ('b2', 'The Fountainhead', 'Ayn Rand', 'epub', '[]', '2026-01-02');
  `);

  class ClarifyFakeOpenAI {
    constructor() {
      this.chat = {
        completions: {
          create: async () => ({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    needsClarification: true,
                    questions: [
                      {
                        id: 'q1',
                        question: 'Which angle of creative ambition do you want to compare?',
                        options: ['Engineering leadership', 'Individualism vs management'],
                      },
                    ],
                  }),
                },
              },
            ],
          }),
        },
      };
    }
  }

  const { clarifyResearchQuery } = loadResearchModule({ db, fakeOpenAI: ClarifyFakeOpenAI });
  const res = await clarifyResearchQuery({ query: 'Compare ambition' });
  assert.equal(res.needsClarification, true);
  assert.equal(res.questions.length, 1);
  assert.equal(res.questions[0].id, 'q1');
  assert.deepEqual(Array.from(res.questions[0].options), ['Engineering leadership', 'Individualism vs management']);
});

test('edit-only follow-ups skip planning and sub-agent retrieval and jump straight to surgical patching', async (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE books (id, title, author, file_type, toc_json, last_opened_at);
    CREATE TABLE reading_progress (book_id, current_cfi, progress_percent);
    CREATE TABLE chunks (id, book_id, chunk_id, chapter_name, text, coordinates_json, embedding);
    INSERT INTO books VALUES ('b1', 'The Soul of a New Machine', 'Tracy Kidder', 'epub', '[]', '2026-01-01');
  `);

  let llmCallCount = 0;
  class PatchOnlyFakeOpenAI {
    constructor() {
      this.chat = {
        completions: {
          create: async (opts) => {
            llmCallCount += 1;
            const sys = String(opts.messages?.[0]?.content || '');
            assert.ok(sys.includes('surgical line-by-line edit'), 'calls ONLY the surgical patcher');
            return {
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      summary: 'Removed Open Questions section',
                      patches: [{ op: 'delete', start_line: 4, end_line: 5 }],
                    }),
                  },
                },
              ],
            };
          },
        },
      };
    }
  }

  const { isPureBriefEditFollowUp, streamDeepResearch } = loadResearchModule({
    db,
    fakeOpenAI: PatchOnlyFakeOpenAI,
  });

  assert.equal(isPureBriefEditFollowUp('remove the Open Questions section'), true);
  assert.equal(isPureBriefEditFollowUp('remove executive summary and redistribute claims into body'), true);
  assert.equal(isPureBriefEditFollowUp('delete the second bullet under Key Findings'), true);
  assert.equal(isPureBriefEditFollowUp('remove the intro and add quotes from chapter 4'), false);

  const events = [];
  await streamDeepResearch({
    query: 'remove the Open Questions section',
    previousBrief: ['# Summary', 'Eagle shipped [1].', '', '## Open Questions', '- What happened next?'].join('\n'),
    previousReferences: [
      {
        index: 1,
        id: 'b1_chunk_3',
        book_id: 'b1',
        book_title: 'The Soul of a New Machine',
        book_author: 'Tracy Kidder',
        chapter_name: 'Ch 1',
        chunk_id: 3,
        text: 'Eagle shipped.',
        score: 0.9,
      },
    ],
    onEvent: (e) => events.push(e),
  });

  assert.equal(llmCallCount, 1, 'makes only 1 LLM call (zero planner/sub-agent/gap-check calls)');
  assert.equal(events.some((e) => e.type === 'sub_task_start'), false);
  const patchEvt = events.find((e) => e.type === 'patch');
  assert.ok(patchEvt);
  assert.equal(patchEvt.patched_brief, ['# Summary', 'Eagle shipped [1].', ''].join('\n'));
});
