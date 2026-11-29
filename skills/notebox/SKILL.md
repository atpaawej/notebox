---
name: notebox
description: Manage local Markdown notes, nested folders, tags, attachments, and trash via the notebox CLI. Use when the user asks to read, search, create, update, organize, or clean up notes in Notebox.
---

# Notebox CLI

`notebox` manages a local-first Apple Notes vault stored as Markdown files with YAML frontmatter inside OS folders, indexed in SQLite FTS5. No background daemon is required for CLI operations.

## Global Flags

- `--dir <path>` / `-d <path>`: Override vault directory (defaults to `NOTEBOX_DIR` or `~/.notebox`).
- `--json`: Emit structured JSON on stdout/stderr. Always pass `--json` when parsing output programmatically.

## Commands

### Notes
- `notebox note list [--folder <path>] [--tag <tag>] [--trashed] --json`
- `notebox note get <id> --json`
- `notebox note create [--title <title>] [--body <markdown|->] [--folder <path>] [--tag <tag>...] [--pin] --json`
- `notebox note update <id> [--title <title>] [--body <markdown|->] [--folder <path>] [--pin|--unpin] --json`
- `notebox note pin <id> --json`
- `notebox note unpin <id> --json`
- `notebox note move <id> [--folder <path>] --json`
- `notebox note delete <id> --json` (soft delete to Trash)
- `notebox note restore <id> --json`
- `notebox note search <query> --json` (SQLite FTS5 across title, body, tags)

### Folders
- `notebox folder list --json`
- `notebox folder create <path> --json` (supports nested paths like `Work/Projects`)
- `notebox folder rename <from> <toName> --json`
- `notebox folder move <from> [--to <parent>] --json`
- `notebox folder delete <path> --json` (moves all notes in folder & subfolders to Trash)

### Tags
- `notebox tag list --json`
- `notebox tag add <noteId> <tag> --json`
- `notebox tag remove <noteId> <tag> --json`

### Attachments
- `notebox attachment add <noteId> <filePath> --json`
- `notebox attachment list <noteId> --json`
- `notebox attachment remove <noteId> <attachmentId> --json`

### Trash
- `notebox trash list --json`
- `notebox trash restore <id> --json`
- `notebox trash purge <id> --json`
- `notebox trash empty --json`

## Exit Codes

- `0`: Success
- `1`: Internal/unexpected error
- `2`: Not found (`NOTE_NOT_FOUND`, `FOLDER_NOT_FOUND`, `ATTACHMENT_NOT_FOUND`)
- `3`: Validation error (`VALIDATION_ERROR`)
- `4`: Conflict (`CONFLICT`)
