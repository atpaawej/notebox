# Notebox — Architecture & Design Spec

Captured from the `/grill-with-docs` design session. See also [GLOSSARY.md](../GLOSSARY.md) and `docs/adr/` for domain language and architectural decisions.

---

## 1. Product Vision & Scope

**Notebox** is a local-first, dark-only **Apple Notes alternative** distributed as an npm package (`notebox`), with first-class **AI agent support** via an agent-friendly CLI and a `SKILL.md` installable with `npx skills add atpaawej/notebox`.

### v1 Scope
- **Notes:** Rich WYSIWYG editing (headings, lists, clickable checklists, code blocks, links, tables) backed by Markdown.
- **Folders:** Nested folders, unfiled notes (`folder: null`), and deleting a folder moves its notes (and subfolders' notes) to **Trash**.
- **Tags:** `#tag` filtering across folders.
- **Pinning:** Pin important notes to the top of the list.
- **Full-text search:** Instant search powered by SQLite FTS5.
- **Attachments:** Images and binary files embedded/linked in notes.
- **Trash:** Soft delete, restore, manual empty, and 30-day auto-purge.
- **AI Agent Support:** External AI agents (Claude Code, Antigravity, Cursor, Codex, etc.) read, search, create, update, and organize notes in real time via CLI + Skill. No embedded LLM chat or API key management inside Notebox.

### Deferred (Post-v1)
- Password-locked / encrypted notes
- Smart Folders (saved filter queries)
- Freehand drawing / sketching
- Multi-user accounts & collaborative sharing

---

## 2. Storage & Filesystem Layout

Default data directory: `~/.notebox/` (overridable via `--dir` or `NOTEBOX_DIR`).

- **Folders as OS directories:** Nested folders map directly to OS directories (e.g., `~/.notebox/Work/Projects/`). Empty folders are empty OS directories.
- **Notes as `<id>.md`:** Each note is stored as `<id>.md` inside its folder directory (or at the root for unfiled notes), with `title`, `tags`, `pinned`, `createdAt`, `updatedAt`, and `trashedAt` in YAML frontmatter. Renaming a note's title never renames its file, and duplicate titles never collide.
- **System state in `.meta/`:**
  - `.meta/index.db` — SQLite database (`WAL` mode, `busy_timeout = 5000ms`, `FTS5` virtual table) for fast queries and full-text search.
  - `.meta/attachments/` — Binary attachments.
  - `.meta/trash/` — Soft-deleted notes (auto-purged after 30 days, or manually via Empty Trash).

See [0001-hybrid-markdown-sqlite-storage.md](./adr/0001-hybrid-markdown-sqlite-storage.md) and [0003-os-directories-with-id-filenames.md](./adr/0003-os-directories-with-id-filenames.md).

---

## 3. Realtime Sync & Concurrency

- **Direct-write shared core:** Both the CLI and the local Web Server read/write Markdown + SQLite directly through the shared `Vault` module. No background daemon is required for AI agents to use the CLI.
- **File-watcher + SSE:** When the Web Server is running, `chokidar` watches the data directory (debounced) and reconciles external/CLI edits into SQLite, streaming live updates to connected browsers via SSE (`/events`).
- **Non-destructive external-edit guard:**
  - If the Web UI editor has **no unsaved local edits**, an incoming SSE update refreshes the open note seamlessly in real time.
  - If the user **has unsaved local edits**, the UI displays a non-blocking banner (*"Updated externally — Reload or Keep Mine"*) so an AI agent never silently overwrites in-progress typing.

See [0002-direct-write-core-with-watcher-realtime.md](./adr/0002-direct-write-core-with-watcher-realtime.md).

---

## 4. Codebase Design (Deep Modules & Seams)

Organized around deep modules with no hypothetical abstractions:

- **`src/core/` (`Vault`):** Deep module exposing `openVault(dir)`. Hides YAML frontmatter parsing, `<id>.md` I/O, OS folder traversal, SQLite WAL + FTS5 indexing, reconciliation, and 30-day Trash purge behind one small interface. Tested directly against real temp directories (`mkdtemp`) with no filesystem or DB mocks.
- **`src/watcher/` (`Watcher`):** Wraps `chokidar`, debouncing, and index reconciliation behind a typed `onChange(listener)` interface.
- **`src/server/`:** Thin Hono HTTP + SSE adapter mapping `/api/*` and `/events` to `Vault` and `Watcher`, plus serving the built React app.
- **`src/cli/`:** Thin `commander` adapter mapping CLI subcommands (`--json`, `--dir`, stdin `-`) to `Vault`.
- **`src/web/`:** React + Vite + Tailwind CSS + TipTap frontend.

---

## 5. CLI & Skill Interface

- **Web UI launch:** `notebox` / `notebox open` starts the local Hono server + watcher and opens the browser (`--port`, `--no-open`).
- **Subcommands** (all supporting `--json`, `--dir` / `NOTEBOX_DIR`, and stdin `-` for note body):
  - `notebox note <list|get|create|update|delete|restore|pin|unpin|move|search>`
  - `notebox folder <list|create|rename|move|delete>`
  - `notebox tag <list|add|remove>`
  - `notebox attachment <add|list|remove>`
  - `notebox trash <list|restore|purge|empty>`
- **Agent Skill:** `skills/notebox/SKILL.md` at the repo root, installable via `npx skills add atpaawej/notebox`.

---

## 6. UI, Typography & Motion Design

### Visual & Layout (Dark-Only)
- **Layout:** Classic Apple Notes 3-pane layout with responsive collapse on narrow viewports:
  1. **Left Sidebar (collapsible, translucent `#212123` with `backdrop-filter: blur(20px)`):** All Notes, Tags, nested Folders tree, and Trash.
  2. **Middle Note List (`#252528`):** Instant search bar, Pinned section above chronological notes (title, 1–2 line snippet, relative date, tag/attachment indicators).
  3. **Right Editor Pane (`#1C1C1E`):** Distraction-free TipTap WYSIWYG editor with action bar (Pin, Tags, Attach, Delete/Restore), formatting toolbar, clickable checklists, inline images, and the external-edit banner.
- **Palette (macOS Apple Notes Dark Mode):** Deep charcoal editor (`#1C1C1E`), elevated note list (`#252528`), translucent sidebar (`#212123`), crisp white/off-white ink (`#FFFFFF` / `#F2F2F7`), muted secondary (`#8E8E93` / `#98989D`), hairline dividers (`rgba(255, 255, 255, 0.08)`), and macOS System Blue (`#0A84FF`) for active selections, primary actions, links, and checklist states. See [0004-apple-dark-system-blue-theme.md](./adr/0004-apple-dark-system-blue-theme.md).

### Typography
- **Typeface:** Native system font stack (`-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif`) for optical sizing and zero-latency rendering; `ui-monospace` for code blocks.
- **Scale & Measure:** `1rem` (`16px`) note body, unitless `1.55` line-height, `68ch` max editor width; descending headings (`-0.02em` tracking on H1); `tabular-nums` on note counts and timestamps; `16px` inputs on mobile to prevent iOS zoom.
- **Title flow:** Seamless title at the top of the editor canvas (pressing `Enter` flows into the note body, synced to YAML `title`).

### Motion & Restraint
- **Zero animation (instant):** Switching notes, toggling checklists, typing, `Cmd/Ctrl+K` quick-switcher, `Cmd/Ctrl+N` new note, and all 100+/day keyboard actions.
- **Press feedback:** Action buttons use `:active { transform: scale(0.97) }` (`120ms`, `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`), with hover states gated behind `@media (hover: hover) and (pointer: fine)`.
- **Popovers & menus:** Origin-aware `scale(0.95)` + `opacity: 0` → `1` in `150ms` `--ease-out` (never `scale(0)`).
- **Toasts & external-edit banner:** Enter/exit along the same edge with CSS transitions + `@starting-style`.
- **Responsive drawer & a11y:** Mobile sidebar uses `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)` (`250ms`), and `@media (prefers-reduced-motion: reduce)` replaces transforms with gentle opacity fades.

---

## 7. Tech Stack

- **Runtime & Build:** TypeScript (ESM), Node.js, `tsup` + `vite`
- **Core:** `better-sqlite3`, `gray-matter`, `chokidar`
- **CLI & Server:** `commander`, `hono`, `@hono/node-server`
- **Frontend:** React, Vite, Tailwind CSS, TipTap (`@tiptap/react` + Markdown extension)
