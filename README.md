# Gnoril Desktop

Cross-platform local-first desktop app for reading EPUB and PDF books with an integrated AI reading companion. Built with Electron, React, TypeScript, SQLite (FTS5 + local vector search), and local ONNX embeddings — no Docker or Python required.

## Development

```bash
npm install
npx electron-builder install-app-deps
npm run dev
```

> On Linux machines with CUDA 13+, set `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` during `npm install` to use the built-in CPU ONNX runtime.

## Build & Package

```bash
npm run typecheck
npm run build
npm run dist        # Build installer for current OS (AppImage, DMG, NSIS)
```

## Architecture

- **Main process (`src/main/`)**:
  - `db.ts`: Local SQLite database (WAL mode + FTS5 full-text index) stored in OS `userData/gnoril-data/`.
  - `embeddings.ts`: Local ONNX embeddings (`Xenova/jina-embeddings-v2-small-en`, quantized) via `@huggingface/transformers`.
  - `ingestion.ts`: EPUB (`jszip` + `cheerio`) and PDF (`pdfjs-dist`) parsing, chunking, and background indexing.
  - `search.ts`: Hybrid cosine vector + FTS5 BM25 search with Reciprocal Rank Fusion (RRF).
  - `agent.ts`: Multi-turn OpenAI-compatible tool-calling agent (10 book/reading/annotation tools, streaming citations).
  - `localServer.ts`: Ephemeral `127.0.0.1` HTTP/SSE server bridging the React renderer.
- **Renderer (`src/renderer/`)**: React 19 + Tailwind CSS + EPUB/PDF readers + streaming AI chat + Settings UI (BYOK OpenAI-compatible API key / local Ollama / LM Studio).

## License

Apache-2.0
