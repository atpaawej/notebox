# OS directories for folders with stable ID filenames

Folders map directly to OS directories under the Notebox data root (e.g., `Work/Projects/`), while individual notes are stored as `<id>.md` files inside those directories with `title` and metadata in YAML frontmatter. System state (SQLite index, attachments, and trashed notes) lives under `.meta/`. This avoids `folders.json` synchronization and filename collisions on duplicate titles, while keeping folder organization directly visible on the filesystem.
