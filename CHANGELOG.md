# Changelog

All notable changes to Gnoril Desktop are documented in this file.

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
