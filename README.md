<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/dark.jpg">
    <source media="(prefers-color-scheme: light)" srcset="./assets/light.jpg">
    <img alt="gnoril" src="./assets/light.jpg" width="1200">
  </picture>
</p>


**Open knowledge harness for reading and cited research.**

Reading shouldn't mean copy-pasting passages into a browser tab or uploading your library to someone else's cloud. Gnoril puts a clean, distraction-free EPUB & PDF reader and a cited AI research companion in one native desktop app.

- **Your books stay on your machine.** Library files, highlights, notes, chat history, and search indexes live locally — no account, no cloud lock-in, no Docker.
- **Local Wi-Fi Sync with Mobile.** Pair Gnoril Desktop with [**Gnoril Mobile**](https://github.com/gnoril/gnoril-mobile) on the same Wi-Fi using a one-time 6-digit code to sync EPUB/PDF books, reading progress, highlights, bookmarks, collections, reading streaks, and local embeddings — with zero cloud dependency.
- **Research Mode & Whole-Library Chat.** Run structured, cited research across your library or chat in the global **Chat** view (`/chat`) with dedicated session history, a tool-calling agent that reads TOCs and full chapters, and an embedded resizable EPUB/PDF preview panel right next to your conversation.
- **Ask questions with real citations.** Gnoril searches across chapters, exact passages, your highlights, and your notes — with clickable, sequentially numbered citations (`[1]`, `[2]`, …) that jump straight to the exact spot in the book.
- **Reference anything as you chat.** Type `#` to pull in chapters or `@` to reference your highlights right from the chat bar.
- **Connect to Claude & Cursor (Built-in MCP Server).** Enable the local MCP server (`127.0.0.1:43115/mcp`) in Settings so Claude Code, Cursor, or Claude Desktop can search across your library, highlights, and notes — or even import books directly from a local path or URL. See [docs/mcp.md](docs/mcp.md).
- **Bring your own AI.** Works with OpenAI, Anthropic-compatible endpoints, OpenRouter, or completely offline local models via Ollama and LM Studio.
- **Distraction-free reading.** Obsidian-style light & dark color palettes (including theme-aware PDF dark mode), highlight colors & styles (`background`, `text`, `underline`, `strike`), customizable typography, persistent reading progress, and fast EPUB & PDF rendering.

## Download

Grab the latest installer for your OS from [**Releases**](https://github.com/gnoril/gnoril/releases/latest):

- **Linux**: `.AppImage`, `.deb`, or `.pacman`
- **macOS**: `.dmg`
- **Windows**: `.exe`

### Companion Mobile App

Grab [**Gnoril Mobile**](https://github.com/gnoril/gnoril-mobile/releases/latest) to read offline and sync over your local Wi-Fi:

- **Android**: Direct APK (`arm64-v8a` and `armeabi-v7a`) — Google Play coming soon
- **iOS**: Unsigned `.ipa` (AltStore / SideStore / Sideloadly) — App Store coming soon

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
