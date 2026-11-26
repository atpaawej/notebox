# Hybrid Markdown and SQLite storage

Notebox stores notes as plain Markdown files (with frontmatter) as the source of truth, paired with a SQLite database for full-text search and metadata indexing. This keeps notes human-readable, portable, and git-friendly like plain files, while supporting fast queries, tags, folders, and realtime UI/CLI access without scanning the filesystem on every read.
