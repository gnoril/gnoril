# Local MCP Server Guide

Gnoril includes a built-in **Model Context Protocol (MCP)** server so external AI agents — **Claude Code**, **Cursor**, **Claude Desktop**, **Windsurf**, and any Streamable HTTP MCP client — can search your local EPUB & PDF library, read passages, inspect highlights, and save notes directly on your machine.

No cloud uploads. No separate API key required in Gnoril.

## Enable in Gnoril

1. Open **Gnoril** → **Settings** (bottom-left sidebar).
2. Scroll to **Local MCP Server** and click **Enable MCP**.
3. The server starts immediately on `http://127.0.0.1:43115/mcp` (port configurable).

## Connect Your AI Client

### Claude Code

```bash
claude mcp add --transport http gnoril http://127.0.0.1:43115/mcp
```

### Cursor

Add to `.cursor/mcp.json` (project or `~/.cursor/mcp.json` globally):

```json
{
  "mcpServers": {
    "gnoril": {
      "url": "http://127.0.0.1:43115/mcp"
    }
  }
}
```

### Claude Desktop

Add to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "gnoril": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://127.0.0.1:43115/mcp"]
    }
  }
}
```

## Available MCP Tools (11)

| Tool | Description |
|---|---|
| `list_books` | List all EPUB & PDF books in your library with reading progress |
| `search_library` | Cross-book hybrid (vector + BM25) search across books, highlights, and notes |
| `search_book` | Hybrid semantic + keyword search within a specific book (supports `spoiler_free`) |
| `search_exact_text` | Exact case-insensitive phrase, name, or quote lookup inside a book |
| `get_book_toc` | Enriched Table of Contents with `chunk_start` / `chunk_end` ranges |
| `get_chapter_chunks` | Read sequential chunks of a chapter (paginated) |
| `get_chunks_by_range` | Read contiguous chunks `[start_chunk_id, end_chunk_id]` |
| `get_current_reading_passage` | Fetch the passage around your current reading position |
| `get_highlights` | List highlights and inline annotations (one book or whole library) |
| `get_notes` | List standalone notes (one book or whole library) |
| `create_note` | Save a new standalone note linked to a book |

## Example Prompts

- *"List my books in Gnoril and find where distributed consensus is discussed across all of them."*
- *"Pull my highlights from The Fountainhead and organize the main themes into a note in Gnoril."*
- *"Check what I'm currently reading in Gnoril and explain the passage without spoiling later chapters."*

## Privacy & Security

- The MCP server binds **strictly to `127.0.0.1`** (never `0.0.0.0`) and rejects non-loopback `Host` and `Origin` headers to prevent DNS rebinding.
- All indexing, embeddings, and SQLite queries execute 100% locally on your machine.
