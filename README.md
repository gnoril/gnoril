<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/gnoril/gnoril/main/src/renderer/public/gnoril-light.png" />
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/gnoril/gnoril/main/src/renderer/public/gnoril.png" />
    <img src="https://raw.githubusercontent.com/gnoril/gnoril/main/src/renderer/public/gnoril.png" alt="Gnoril Logo" width="96" />
  </picture>
</p>

<p align="center">
  <img src="assets/gnoril-demo.gif" alt="Gnoril Demo" width="100%" />
</p>

<p align="center">
  <strong>An AI-native EPUB &amp; PDF desktop reader.</strong><br />
  Read, highlight, take notes, and talk to your books — completely local-first.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-blue.svg" alt="License: Apache 2.0" /></a>
  <a href="https://gnoril.com/download"><img src="https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Linux-555.svg" alt="Platforms: macOS | Windows | Linux" /></a>
  <img src="https://img.shields.io/badge/LLM-OpenAI--Compatible-10a37f.svg" alt="OpenAI Compatible" />
</p>

## Why Gnoril?

Reading deeply shouldn't mean copy-pasting passages into a browser tab or uploading your library to someone else's cloud. Gnoril puts a clean, distraction-free EPUB & PDF reader and a cited AI reading companion in one native desktop app.

- **Your books stay on your machine.** Library files, highlights, notes, chat history, and search indexes live locally — no account, no cloud lock-in, no Docker.
- **Ask questions with real citations.** Gnoril searches across chapters, exact passages, your highlights, and your notes, and cites the exact spots in the book.
- **Reference anything as you chat.** Type `#` to pull in chapters or `@` to reference your highlights right from the chat bar.
- **Connect to Claude & Cursor (Built-in MCP Server).** Enable the local MCP server (`127.0.0.1:43115/mcp`) in Settings so Claude Code, Cursor, or Claude Desktop can search across your entire book library, highlights, and notes — see [docs/mcp.md](docs/mcp.md).
- **Bring your own AI.** Works with OpenAI, Anthropic-compatible endpoints, OpenRouter, or completely offline local models via Ollama and LM Studio.
- **Distraction-free reading.** Clean light & dark modes, customizable typography, persistent reading progress, and fast EPUB & PDF rendering.

## Download

Grab the latest installer for your OS from [**Releases**](https://github.com/gnoril/gnoril/releases/latest):

- **Linux**: `.AppImage` or `.deb`
- **macOS**: `.dmg`
- **Windows**: `.exe`

### First-Time Setup

1. Open Gnoril and drop in any `.epub` or `.pdf`.
2. Gnoril indexes the book locally on your machine (first run downloads a small ~33 MB embedding model once).
3. Open **Settings** to add your OpenAI-compatible API key — or point it at a local Ollama / LM Studio endpoint — and start chatting with your book.

## Building from Source

Built with Electron, React, TypeScript, SQLite (FTS5 + local vector search), and local ONNX embeddings (`@huggingface/transformers`).

```bash
npm install
npx electron-builder install-app-deps
npm run dev       # Run in development
npm run dist      # Package installer for your current OS
```

> **Linux (CUDA 13+):** Set `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` during `npm install` to use the built-in CPU ONNX runtime.

## License

Apache-2.0 — see [LICENSE](LICENSE).
