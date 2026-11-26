# Direct-write shared core with file-watcher realtime

Both the CLI and the local Web Server write directly to Markdown files and SQLite (configured in WAL mode with `busy_timeout`) through a shared core library, rather than routing CLI commands through a background daemon. When the Web Server is running, it watches the data directory and streams changes to connected browsers via SSE. This keeps AI agent CLI calls daemon-free and reliable while still supporting realtime UI updates and external file edits.
