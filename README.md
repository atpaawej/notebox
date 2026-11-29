# Notebox

A local-first, dark-only Apple Notes alternative distributed as an npm package (`notebox`), with first-class AI agent support via an agent-friendly CLI and `SKILL.md`.

## Features

- **Notes:** Rich WYSIWYG editing (headings, lists, clickable checklists, code blocks, links, tables) backed by plain Markdown files.
- **Folders:** Nested folders mapped directly to OS directories, plus unfiled notes.
- **Tags:** `#tag` filtering across folders.
- **Pinning:** Pin important notes to the top of the list.
- **Full-text search:** Instant search powered by SQLite FTS5.
- **Attachments:** Images and binary files embedded or linked in notes.
- **Trash:** Soft delete, restore, manual empty, and 30-day auto-purge.
- **AI Agent Support:** External AI agents read, search, create, update, and organize notes in real time via the CLI and `SKILL.md` (`npx skills add atpaawej/notebox`).

## CLI

Launch the local web UI (starts with a system tray icon and prompts once to enable login auto-start):

```bash
notebox                         # Start server + tray, prompt for auto-start, & open Web UI
notebox open --no-tray          # Run without a system tray icon
notebox autostart enable        # Auto-start Notebox in the system tray on login
notebox autostart disable       # Remove login auto-start
notebox autostart status        # Check auto-start status
```

Manage notes, folders, tags, attachments, and trash (all subcommands support `--json`, `--dir` / `NOTEBOX_DIR`, and stdin `-` for note body):

```bash
notebox note <list|get|create|update|delete|restore|pin|unpin|move|search>
notebox folder <list|create|rename|move|delete>
notebox tag <list|add|remove>
notebox attachment <add|list|remove>
notebox trash <list|restore|purge|empty>
```

## Storage Layout

Default data directory is `~/.notebox/` (overridable via `--dir` or `NOTEBOX_DIR`):

- **Folders:** Nested OS directories (e.g., `~/.notebox/Work/Projects/`).
- **Notes:** `<id>.md` files with YAML frontmatter (`title`, `tags`, `pinned`, `createdAt`, `updatedAt`, `trashedAt`).
- **System state (`.meta/`):** SQLite index (`.meta/index.db` in WAL mode with FTS5), binary attachments (`.meta/attachments/`), and soft-deleted notes (`.meta/trash/`).

## Documentation

- [Architecture & Design Spec](docs/notebox.md)
- [Architecture Decision Records](docs/adr/)
- [Domain Glossary](GLOSSARY.md)
- [Coding & Testing Standards](CODING_STANDARDS.md)
- [Agent Instructions](AGENTS.md)

## Development

```bash
bun install
bun run check   # tsc --noEmit + biome check
bun run test    # vitest run
```
