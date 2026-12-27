# Changelog

All notable changes to Gnoril Desktop are documented in this file.

## [0.4.18] - 2026-12-27

### Fixed
- **Gnoril Fusion Separation**: keeps Gnoril Fusion as an independent toggle without overwriting or exposing BYOK `Base URL`, `API Key`, `Model`, or cloud session tokens (#212) — @thlurte

## [0.4.17] - 2026-12-27

### Added
- **Gnoril Fusion Auto-Token**: automatically attaches the user's own `gnl1.` cloud session token when selecting Gnoril Fusion (#209) — @thlurte

## [0.4.16] - 2026-12-27

### Added
- **Gnoril Fusion Settings**: renamed Settings tabs to `Intelligence` and `Sync`, added dedicated `Gnoril Fusion` hosted-compute card with live 5-hour & weekly AI quota progress bars (#206) — @thlurte
- **AI Indexing Metering & Boilerplate Skip**: tags indexing calls with `X-Gnoril-Role: indexing`, skips boilerplate chapters, caps summaries at `max_tokens: 280`, and keeps standard Chat replies concise by default (#205) — @thlurte

## [0.4.15] - 2026-12-27

### Fixed
- **Cloud Sync Parity**: applies incoming tombstones and Last-Write-Wins `reading_progress` on pull, populates `chunks_fts` alongside pulled embeddings, deduplicates pulled books by title/author, and skips redundant `.embeddings.json` re-uploads (#202) — @thlurte

## [0.4.14] - 2026-12-27

### Added
- **Full Cloud Sync**: syncs `chat_sessions`, `chat_messages`, `reader_preferences` (no API keys), `sync_tombstones`, and pulls `.embeddings.json` into SQLite `chunks` (#198, #199) — @thlurte

## [0.4.13] - 2026-12-27

### Added
- **Two-Way Cloud Sync**: pulls missing books from S3 via `/v1/books/download-url` and merges remote annotations, bookmarks, and reading sessions from `GET /v1/sync/state` into local SQLite (#195) — @thlurte

## [0.4.12] - 2026-12-26

### Added
- **Full Cloud Sync**: syncs `books` metadata, `bookmarks`, and `reading_sessions` alongside EPUB/PDF files, chunk embeddings, progress, annotations, and collections (#192) — @thlurte

## [0.4.11] - 2026-12-26

### Fixed
- **Cloud Sync Book Paths**: resolve relative `/uploads/` book paths under `userData/gnoril-data` so local EPUB/PDF files upload to Gnoril Cloud alongside embeddings (#189) — @thlurte

## [0.4.10] - 2026-12-26

### Added
- **Gnoril Cloud Sync Client**: added **Sync now** button in Settings to upload books, per-book chunk embeddings, reading progress, annotations, and collections to Gnoril Cloud (#186) — @thlurte

## [0.4.9] - 2026-12-26

### Fixed
- **Single Instance**: opening a `gnoril://` sign-in link no longer spawns a second window; the running app receives the token and shows Gnoril Cloud Sync as `On` (#183) — @thlurte

## [0.4.8] - 2026-12-26

### Fixed
- **Cloud Sign-In Handoff**: registered the `gnoril://` URL scheme in Linux/macOS/Windows installers and switched to signed device tokens issued by the cloud API, so signing in at app.gnoril.com now connects the desktop app (#180) — @thlurte
- **Release CI**: site version bump no longer overwrites the mobile download version (#179) — @thlurte

## [0.4.7] - 2026-12-26

### Fixed
- **Cloud Sign-In State**: Settings now shows `On`/`Off` for Gnoril Cloud Sync, with Sign in / Sign out, and minimal copy (#176) — @thlurte

## [0.4.6] - 2026-12-26

### Added
- **Gnoril Cloud Sign-In & Deep Link Protocol**: added optional Gnoril Cloud Sync sign-in button in Settings (`Off` by default), registered `gnoril://` deep-link protocol (`open-url` + `second-instance`), and encrypted session token persistence via Electron `safeStorage` (#171, #172) — @thlurte
- **QR Pairing Code & mDNS Broadcast**: renders scannable QR code in Settings alongside the 6-digit pairing code and advertises `_gnoril-sync._tcp` on the local network via `bonjour-service` (#166) — @thlurte

### Fixed
- **Auto-Updater Version Sync**: stamps `package.json` version automatically from git release tags in `release.yml` so `electron-updater` always sees new releases — @thlurte

## [0.4.3] - 2026-12-26

### Added
- **Sync Tombstones & Canonical Embeddings**: added `sync_tombstones` table with deletion propagation on `DELETE` endpoints (annotations, bookmarks, collections, and books), `updated_at` LWW note/color merges, and canonical `chapter_name` & `text` returned on `GET /sync/books/:hash/embeddings` (#156, #158, #160, #162) — @thlurte

### Performance
- **Streamed LAN Uploads**: `POST /sync/books/upload` now streams directly to disk with incremental SHA-256 hashing and a 250 MB cap (#159, #162) — @thlurte

## [0.4.2] - 2026-12-26

### Added
- **Local Wi-Fi Sync Server**: opt-in LAN sync server (`0.0.0.0:43116`) with one-time 6-digit pairing codes, SHA-256-hashed Bearer device tokens, content-hash book deduplication, file upload/download, and bidirectional `/sync/state` merge for progress, highlights, bookmarks, collections, and reading streaks (#153) — @thlurte
- **Local Sync Settings UI**: new **Local Sync** tab in Settings with live toggle, LAN address/port controls, pairing code rotation, and paired-device revocation (#153) — @thlurte

### Changed
- **Tagline Update**: updated desktop description to "Open knowledge harness for reading and cited research." (#152) — @thlurte

## [0.4.0] - 2026-12-25

### Added
- **Local-First Deep Research Mode**: 3-stage `streamDeepResearch` pipeline (Planner → Parallel Local Search Agents → Brief Synthesizer) exposed via `POST /research/stream` with full `AbortSignal` cancellation (#82, #130) — @thlurte
- **Gap-Checking Wave & Citation Verifier**: automatic Wave 2 follow-up search for uncovered angles and post-write `[n]` citation verification event (#83, #130) — @thlurte
- **Split-Screen Research Brief & Source Explorer UI**: `ResearchPanel` with live phase status pills, research plan checklist, citation verification badge, streamed Markdown brief, stop button, Source Explorer sidebar, and `Chat | Research` toggle in `GlobalChatPage` (#84, #130) — @thlurte
- **Lazy SQLite-Cached Chapter Summaries**: `chapter_summaries` table with spoiler-free `start_chunk_id`/`end_chunk_id` bounds, `getOrCreateChapterSummary` using the `indexing` role, and `GET /books/:id/chapter-summaries` (#86, #130) — @thlurte
- **Per-Role LLM Routing**: `getLLMConfig('main' | 'sub_agent' | 'indexing')` with collapsible **Per-Role Model Routing (Optional)** UI in `LLMSettingsModal` (#87, #130) — @thlurte

## [0.3.8] - 2026-12-25

### Added
- **Continue Reading Card**: clickable card below the heatmap on the Library page showing the last-opened book's cover, title, author, chapter, ~600-char last-read passage excerpt, slim progress bar with `% complete` & time left, and an icon-only Resume button (#121, #123).
- **Plain In-Book Search**: added `GET /books/:id/search?q=...` and `InBookSearchPopover` (`Ctrl/Cmd+F`, `/`, and left-side reader header search icon) with highlighted snippets and click-to-jump for EPUB and PDF (#121, #124).
- **Per-Book Bookmarks**: added `bookmarks` SQLite table, `GET/POST/DELETE /bookmarks`, `BookmarksPopover` in the reader header, and a `/bookmarks` page in the left sidebar across Library, Global Chat, and Settings with direct CFI/page deep-linking (#121, #125).
- **Keyboard-Driven Navigation & Neovim Bindings**: added `Ctrl/Cmd+K` quick search/command palette, `?` shortcuts cheat-sheet, `/` library search focus, EPUB iframe keystroke forwarding, `h/l/j/k/gg/G/m/t/c/s` reader bindings, and Global Chat input auto-focus (#122, #127).
- **MCP Server Tools**: added 10 new MCP tools (`get_book_stats`, `get_reading_heatmap`, `list_bookmarks`, `create_bookmark`, `delete_bookmark`, `list_collections`, `create_collection`, `add_book_to_collection`, `remove_book_from_collection`, `create_highlight`) (#126, #127).
- **Highlight Preview Modal**: clicking a highlight in `/highlights` now opens a snippet preview modal with chapter, note, and `Open in Book` deep-link (#48, #127).
- **Semantic Highlight/Note Search**: added `embedding BLOB` migration on `annotations`, async embedding on `POST /annotations`, and hybrid keyword + cosine scoring in `searchLibrary()` (#74, #127).

### Changed
- **Reader & Sidebar Polish**: moved TOC, Search, and Bookmarks to the left side of `ReaderHeader`, switched `No Spoilers` to `Eye`/`EyeOff` icons, gave `Highlights` a distinct `Highlighter` icon, hid popover scrollbars, and removed the `All/EPUB/PDF` & `Import URL` top-bar buttons from Library (#121, #127).

### Performance
- **In-Memory Book Embedding Cache**: added LRU cache (`bookEmbeddingCache`, max 20 books) with cheap `COUNT(*)` validation in `hybridSearch` (#32, #127).
- **True Batched Embeddings**: upgraded `embedBatch` to pass full batches (`batchSize = 16`) to the pipeline with safe sequential fallback (#33, #127).

### Fixed
- **RAG Stream Cancellation**: added `AbortSignal` propagation on SSE disconnect to cancel in-flight LLM tool loops cleanly (#35, #127).
- **PDF Metadata Extraction**: extracted embedded PDF `Title`/`Author` metadata and stripped leading numeric timestamp prefixes from fallback titles (#72, #127).

### Contributors
- @thlurte — Continue Reading card, in-book search, bookmarks, keyboard/nvim bindings, MCP tools, search/embedding perf, and v0.3.8 polish (#32, #33, #35, #48, #72, #74, #121, #122, #123, #124, #125, #126, #127)

## [0.3.7] - 2026-12-23

### Added
- **Reading-Engineered Offline Typography**: bundled 7 SIL OFL 1.1 reading typefaces (`Literata`, `Newsreader`, `Source Serif 4`, `Charis SIL`, `Atkinson Hyperlegible Next`, `Lexend`, `iA Writer Quattro`) as lazy code-split `.woff2` chunks injected directly into `epub.js` iframes with `font-optical-sizing: auto` and a live-preview font picker in `ReaderSettings` (#117, #118).
- **Higher Max Font Size & Shortcuts**: raised `ReaderSettings` font size ceiling from `200%` to `350%` and added `Cmd/Ctrl + = / - / 0` zoom shortcuts in `EpubReader` (#116, #118).
- **Paragraph Indent & Spacing Controls**: added a **Remove Paragraph Indent** toggle (default on) and **Paragraph Spacing** slider (`0.0em–2.0em`, default `0.8em`) in `ReaderSettings` (#113, #118).

### Changed
- **Distraction-Free Hover Controls**: hid left/right page navigation buttons in `EpubReader` & `PdfReader` until nearby edge hover/focus (#114, #118) and auto-hid top-right `ReaderHeader` controls (TOC, Settings, Chat, Close) until hovering the header/top-right corner or when TOC/Chat is open (#115, #118).

### Fixed
- **EPUB Reading Position Drift on Sidebar Toggle & Book Reopen**: fixed the `epub.js` lifecycle race where `view.locationOf(targetCfi)` ran before `hooks.content` applied custom typography/fonts (causing `scrollLeft` to land pages earlier on reopen or sidebar resize), re-anchored cleanly inside `rendered` after `document.fonts.ready`, flushed pending progress immediately on reader unmount (`flushReadingProgress`), and fixed `flow: 'scrolled-doc'` → `'scrolled'` (#118).

### Contributors
- @thlurte — Reading-engineered fonts, 350% zoom, paragraph spacing, hover-only reader controls, and EPUB post-style re-anchoring (#113, #114, #115, #116, #117, #118)

## [0.3.6] - 2026-12-23

### Fixed
- **EPUB Reading Position Jump on Chat Sidebar Open**: removed `annotations` from the `applyStyleSettings` effect dependency array in `EpubReader` so mounting `ChatSidebar` no longer triggers an unanchored `rendition.resize()`, applied themes before resizing with `currentCfiRef`, and ensured the sidebar resize effect explicitly restores `anchorCfi` even if `manager._stageSize` already matched (#110).

### Changed
- **Minimal Left Navigation Sidebar**: removed the horizontal borders below the Gnoril logo and above the bottom Upload/Settings section across `Library`, `GlobalChatPage`, and `SettingsPage` (#110).

### Contributors
- @thlurte — Fix EPUB sidebar resize race and streamline left sidebar dividers (#110)

## [0.3.5] - 2026-12-23

### Changed
- **Reading Heatmap Wide-Screen Layout**: centered the 52-week `<ReadingHeatmap />` grid with `12×12px` cells in a two-column layout alongside a dedicated right-hand stats panel (Total, Streak, Best) and `Less → More` color legend on wide screens (#106).

### Fixed
- **Preserve Reading Position on Chat Sidebar Toggle & Resize**: prevented `loadBookData` from overwriting in-memory/unsaved debounced reading progress when `ChatSidebar` mounts, removed duplicate sync effects in `EpubReader`, and locked the pre-resize CFI across sidebar transitions & drag-resizing (#107).
- **EPUB Iframe Focus & Activity Tracking**: switched active-time focus detection to `!document.hidden && document.hasFocus()` so clicking inside the EPUB iframe no longer falsely pauses the timer, and hooked iframe `pointerdown`/`keydown`/`wheel`/`scroll` events into idle reset (#107).
- **Accurate Personalized Reading Pace & Time Left**: added `start_progress` / `end_progress` columns to `reading_sessions` (with safe SQLite migration), computed personalized WPM strictly from forward non-jump session deltas with 2-decimal progress precision, prevented EPUB `0%` progress overwrites before `locations.generate(1000)` finishes, and stripped consecutive 120-char chunk overlaps when computing book word count (#107).

### Contributors
- @thlurte — Centered heatmap layout, sidebar position preservation, and reading-pace accuracy fixes (#106, #107)

## [0.3.4] - 2026-12-23

### Added
- **Collections**: custom shelves/folders (`collections` + many-to-many `collection_books` SQLite tables with cascading deletes), full CRUD & membership API routes, **Collections** filter pills, **+ New Collection** modal, and **Add to collection** folder button on book cards (#100, #103).
- **Reading Activity Heatmap & Streaks**: `reading_sessions` SQLite table, focus/blur/visibility/2.5-min idle-aware active reading timer in `BookReader`, `GET /stats/heatmap?days=365` with current & longest streak stats, and a compact collapsible 52-week `<ReadingHeatmap />` strip at the top of the Library (#101, #103).
- **Estimated Time Left to Finish**: `GET /books/:id/stats` computing personalized WPM (clamped to `100–600 WPM`, falling back to `250 WPM` until ≥10 active minutes are logged) with a subtle `~Xh Ym left` pill in `BookReader` (#102, #103).

### Contributors
- @thlurte — Collections, reading activity heatmap, and time-left estimate (#100, #101, #102, #103)

## [0.3.3] - 2026-12-23

### Fixed
- **Packaged Linux `sharp` / `libvips` Load Error**: added `node_modules/@img/**/*` to `build.asarUnpack` in `package.json` so `libvips-cpp.so` is unpacked from `app.asar` and book upload/indexing works on `.AppImage`, `.deb`, and `.pacman` builds (#96).

### Contributors
- @thlurte — Fix `asarUnpack` for `@img` native binaries (#96)

## [0.3.2] - 2026-12-23

### Fixed
- **EPUB Exact Citation Navigation**: clicking an inline citation `[n]` or source badge in Book Chat now scrolls directly to and briefly highlights the exact cited passage inside the rendered EPUB chapter instead of landing at the start of the chapter (works on already-indexed EPUBs without re-ingesting) (#91, #93).
- **Persist `last_opened_at` for Recent Books**: added `POST /books/:id/open` to record millisecond-precision open timestamps when a book loads in the reader, removed the timestamp write side-effect from metadata GETs, and added regression tests in `scripts/test-book-open.mjs` (#31, #90) — thanks to @zvxnz7!

### Changed
- Added `.github/CODEOWNERS`, `.github/labeler.yml`, and `actions/labeler@v5` PR triage workflow for automatic review requests and area labels (#92).

### Contributors
- @zvxnz7 — Persist book-open timestamps & regression tests (#90)
- @thlurte — EPUB exact citation jump & PR triage automation (#92, #93)

## [0.3.1] - 2026-12-22

### Added
- **Spoiler-Free Mode Toggle**: added a **No Spoilers** toggle button in the chat sidebar top bar that passes `spoiler_free` to `/chat/stream` and enforces a sticky server-side `maxChunkId` ceiling across all retrieval tools (`search_book_content`, `search_exact_text`, `get_chapter_chunks`, `get_chunks_by_range`) plus an explicit anti-spoiler prompt rule (#67, #79).

### Fixed
- **Unicode FTS5 Keyword Search**: preserved accented/decomposed Latin, CJK, Cyrillic, and Arabic keywords in both `hybridSearch` and `searchLibrary` FTS5 queries with safe quoting, plus a regression test suite in `scripts/test-search.mjs` (#34, #66) — thanks to [@jsdhwfmax](https://github.com/jsdhwfmax)!
- **Reading Position Resolution (`getPassageByProgress`)**: matched numeric PDF `current_cfi` page numbers against `page_range` / `Page N` instead of falling back to `progress_percent`, and clamped EPUB spine interpolation instead of snapping to the last chunk of the chapter (#69, #76).
- **Duplicate Chapter Names Across Parts**: qualified nested EPUB TOC chapter titles with their parent part during ingestion and instructed the agent to prefer `get_chunks_by_range` when chapter labels repeat (#68, #77).
- **Agent Context & Guardrails**: capped final prompt context to `MAX_CONTEXT_CHUNKS = 20` to prevent citation index drift, instructed the agent to stop after 2–3 empty searches, and guarded unknown single-book `book_id` strings (#70, #78).
- **Library Search Endpoint Hybrid Vector Search**: wired `embedQuery(query)` into `POST /search/library` so it runs full hybrid (vector + FTS5 BM25 + RRF) search instead of keyword-only (#71, #75).

### Contributors
- [@jsdhwfmax](https://github.com/jsdhwfmax) — Unicode FTS5 search & regression tests (#66)
- [@thlurte](https://github.com/thlurte) — Spoiler-free mode, reading position, chapter disambiguation, agent guardrails, and hybrid search API (#75, #76, #77, #78, #79)

## [0.3.0] - 2026-12-19

### Added
- **Global Library Chat** (`/chat`): cross-book chat view with dedicated SQLite sessions separate from per-book chats, tool-calling agent with `book_id` support across all tools, sequential citation renumbering (`[1]..[N]`), inline clickable table/markdown citations, smooth letter-by-letter streaming, and a resizable embedded EPUB/PDF `CitationPreview` sidebar (#53, #55).
- **PDF Outline & Compact Fallback TOC**: extract embedded PDF outlines (`doc.getOutline()`) into real chapter titles during ingestion, and compact page-only fallback TOCs into readable page-range buckets (#56, #58).
- **MCP Book Import Tools**: added `import_book_from_path` and `import_book_from_url` MCP tools so external agents can import EPUB/PDF books directly into the local library (#59, #60).
- **Highlight Color & Style Editing**: added style selector (`background`, `text`, `underline`, `strike`) and synced active color state in `NotePopup` (#46, #47).
- **Settings Navigation Sidebar**: kept the responsive left navigation sidebar visible on `/settings` (#52).

### Fixed
- Removed duplicate `Import URL` button in the library header (#43, #44).
- Fixed missing highlight colors for legacy/default `style: 'highlight'` annotations loaded from SQLite (#45, #50).
- Split EPUB spine `.xhtml` files by `#fragment` TOC anchors for accurate chapter chunk ranges (#57, #58).
- Blended dark-mode PDF pages with the active theme background instead of pitch black (#54).
- Replaced empty-state chat icon with a theme-aware Gnoril logo, moved **Chat** to the top with `FiMessageCircle`, and centered lowercase `gnoril` in the sidebar header (#51, #55, #60).

## [0.2.6] - 2026-12-14

### Fixed
- Fixed clicking EPUB Table of Contents chapters (or toggling sidebars) tearing down and reloading the EPUB rendition back to the previous reading position (#11).
- Fixed EPUB Table of Contents navigation and active-chapter highlighting failing for relative, nested, or URL-encoded TOC hrefs by resolving them against book spine items (#12).

## [0.2.5] - 2026-12-12

### Added
- Added in-app auto-update support (`electron-updater`) with an **Automatic updates** toggle and **Check for Updates** / **Restart & Update** controls in Settings.

## [0.2.4] - 2026-12-11

### Fixed
- Fixed raw `<br>` tags and unstyled table output in AI chat markdown responses.
- Made inline citations (`【n】` and `[n]`) clickable to jump directly to cited book pages.
- Prevented duplicate/lost chat history across sessions and page reloads by synchronizing message IDs with the backend.
- Fixed dark mode theme flashing on startup by applying the theme prior to first paint.
- Fixed dark mode canvas styling and scoped text selection shadow in the PDF reader.
- Fixed chat input cursor focus loss on mention selection and auto-focused chat input when opening the chat sidebar.

## [0.2.3] - 2026-12-11

### Fixed
- Fixed macOS and Windows release builds failing on native module rebuild (`better-sqlite3` node-gyp). Release CI now uses the prebuilt binaries shipped with the package and no longer recompiles native modules.

## [0.2.1] - 2026-12-06

### Fixed
- **Persistent book covers across restarts (Windows/macOS/Linux):** Normalized local upload URLs to relative `/uploads/...` paths before persisting to SQLite, and automatically rewrote any previously stored `http://127.0.0.1:<oldPort>/uploads/...` URLs to the active localhost port on load (auto-healing existing libraries without re-uploading).

## [0.2.0] - 2026-12-06

### Added
- **Local MCP Server (`http://127.0.0.1:43115/mcp`):** Built-in stateless Streamable HTTP MCP server exposing 11 Zod-validated tools (`list_books`, `search_library`, `search_book`, `search_exact_text`, `get_book_toc`, `get_chapter_chunks`, `get_chunks_by_range`, `get_current_reading_passage`, `get_highlights`, `get_notes`, `create_note`) strictly bound to `127.0.0.1` with loopback Host/Origin validation.
- **Cross-Book Hybrid Search (`searchLibrary`):** SQLite FTS5 BM25 + local ONNX cosine vector search with Reciprocal Rank Fusion (RRF), per-book diversity capping, and highlight/note matching across the entire library.
- **Local MCP Server Settings UI:** Live Start/Stop toggle, status indicator, configurable port, and one-click copy configs for Claude Code, Cursor, and Claude Desktop.
- **MCP Documentation:** Added `docs/mcp.md` setup guide and tool reference.
- **Arch Linux Packaging:** Added native `.pacman` release artifact alongside `.AppImage`, `.deb`, `.dmg`, and `.exe`.

### Fixed
- Installed `libarchive-tools` (`bsdtar`) in Linux release CI so `.pacman` packages build cleanly.

## [0.1.1] - 2026-12-06

### Fixed
- Fixed broken sidebar logo on packaged Windows builds by using a relative `./gnoril.png` asset path.
- Removed the redundant `Local User` profile/logout widget from the desktop header.

## [0.1.0] - 2026-12-05

### Added
- Initial standalone cross-platform Electron + React + TypeScript desktop release for macOS (`.dmg`), Windows (`.exe`), and Linux (`.AppImage`, `.deb`).
- Embedded SQLite (WAL + FTS5) storage and local quantized ONNX embeddings (`@huggingface/transformers`).
- EPUB & PDF ingestion with cover extraction and live SSE processing progress.
- Streaming multi-turn OpenAI-compatible tool-calling AI companion with inline citations.
- Light-mode compliant `#`/`@` mention dropdowns and auto-hidden menu bar on Linux/Windows.
