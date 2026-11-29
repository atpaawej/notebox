import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { serve } from "@hono/node-server";
import { Command, CommanderError } from "commander";
import { NoteboxError } from "../core/errors.js";
import { openVault } from "../core/vault.js";
import { createApp } from "../server/app.js";
import type { Note, NoteboxErrorCode, NoteSummary } from "../shared/schemas.js";
import { createWatcher } from "../watcher/watcher.js";
import {
  disableAutostart,
  enableAutostart,
  getAutostartStatus,
  hasPromptedAutostart,
  markAutostartPrompted,
  spawnDetachedTray,
} from "./autostart.js";
import { startTray, type TrayHandle } from "./tray.js";

export type CliIo = {
  stdinText?: () => Promise<string>;
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  openBrowser?: (url: string) => void;
  promptConfirm?: (question: string) => Promise<boolean>;
  isInteractive?: boolean;
  now?: () => Date;
};

type GlobalOpts = {
  dir?: string;
  json?: boolean;
};

export function resolveVaultDir(dirOption?: string): string {
  return path.resolve(dirOption ?? process.env.NOTEBOX_DIR ?? path.join(os.homedir(), ".notebox"));
}

function mapErrorToExitCode(code: NoteboxErrorCode): number {
  switch (code) {
    case "NOTE_NOT_FOUND":
    case "FOLDER_NOT_FOUND":
    case "ATTACHMENT_NOT_FOUND":
      return 2;
    case "VALIDATION_ERROR":
      return 3;
    case "CONFLICT":
      return 4;
    case "INTERNAL_ERROR":
      return 1;
  }
}

async function readProcessStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function defaultOpenBrowser(url: string): void {
  const platform = process.platform;
  const cmd = platform === "darwin" ? "open" : platform === "win32" ? "cmd" : "xdg-open";
  const args = platform === "win32" ? ["/c", "start", "", url] : [url];
  const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
  child.unref();
}

function formatNoteHuman(note: Note): string {
  const tagsLine = note.tags.length > 0 ? `Tags: ${note.tags.map((t) => `#${t}`).join(" ")}\n` : "";
  const folderLine = note.folder !== null ? `Folder: ${note.folder}\n` : "";
  return `${note.title} (${note.id})\n${folderLine}${tagsLine}Updated: ${note.updatedAt}\n\n${note.body}`;
}

function formatNoteListHuman(notes: NoteSummary[]): string {
  if (notes.length === 0) {
    return "No notes found.";
  }
  return notes
    .map((n) => `${n.pinned ? "* " : ""}${n.id}  ${n.title}  (${n.updatedAt})`)
    .join("\n");
}

export async function runCli(argv: string[], io?: CliIo): Promise<number> {
  const stdout = io?.stdout ?? ((text: string) => process.stdout.write(`${text}\n`));
  const stderr = io?.stderr ?? ((text: string) => process.stderr.write(`${text}\n`));
  const readStdin = io?.stdinText ?? readProcessStdin;
  const openBrowser = io?.openBrowser ?? defaultOpenBrowser;

  const program = new Command();
  program
    .name("notebox")
    .description("Local-first Apple Notes alternative with AI agent CLI")
    .version("0.1.0")
    .option("-d, --dir <path>", "Vault directory (defaults to NOTEBOX_DIR or ~/.notebox)")
    .option("--json", "Output JSON")
    .exitOverride()
    .configureOutput({
      writeOut: (str) => stdout(str.trimEnd()),
      writeErr: (str) => stderr(str.trimEnd()),
    });

  function withVault<T>(fn: (vault: ReturnType<typeof openVault>, globals: GlobalOpts) => T): T {
    const globals = program.opts<GlobalOpts>();
    const vault = openVault(resolveVaultDir(globals.dir), { now: io?.now });
    try {
      return fn(vault, globals);
    } finally {
      vault.close();
    }
  }

  async function isServerRunning(url: string): Promise<boolean> {
    try {
      const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(500) });
      if (!res.ok) {
        return false;
      }
      const data = (await res.json()) as { ok?: boolean };
      return data.ok === true;
    } catch {
      return false;
    }
  }

  async function defaultPromptConfirm(question: string): Promise<boolean> {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      const answer = (await rl.question(question)).trim().toLowerCase();
      return answer === "" || answer === "y" || answer === "yes";
    } finally {
      rl.close();
    }
  }

  async function maybePromptAutostart(port: number, vaultDir: string, shouldPrompt: boolean) {
    if (!shouldPrompt) {
      return;
    }
    const status = getAutostartStatus({ port, vaultDir });
    if (status.enabled || hasPromptedAutostart(vaultDir)) {
      return;
    }
    const ask = io?.promptConfirm ?? defaultPromptConfirm;
    const accepted = await ask("Enable Notebox auto-start on login (runs in system tray)? [Y/n] ");
    markAutostartPrompted(vaultDir);
    if (accepted) {
      const next = enableAutostart({ port, vaultDir });
      stdout(`Autostart enabled (${next.platform}): ${next.filePath}`);
    } else {
      stdout("Skipped auto-start. You can enable it later with: notebox autostart enable");
    }
  }

  const startServer = async (opts: { port: string; open: boolean; tray: boolean }) => {
    const globals = program.opts<GlobalOpts>();
    const port = Number.parseInt(opts.port, 10);
    if (Number.isNaN(port) || port < 0 || port > 65535) {
      throw new NoteboxError("VALIDATION_ERROR", `Invalid port: ${opts.port}`);
    }
    const vaultDir = resolveVaultDir(globals.dir);
    const url = `http://127.0.0.1:${port}`;
    const isInteractive = io?.isInteractive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);

    if (port > 0 && (await isServerRunning(url))) {
      await maybePromptAutostart(port, vaultDir, isInteractive && opts.open);
      stdout(`Notebox is already running at ${url}`);
      if (opts.open) {
        openBrowser(url);
      }
      return;
    }

    await maybePromptAutostart(port, vaultDir, isInteractive && opts.open && port > 0);

    const vault = openVault(vaultDir, { now: io?.now });
    const watcher = createWatcher(vault);
    const app = createApp(vault, { watcher });
    const server = serve({
      fetch: app.fetch,
      port,
      hostname: "127.0.0.1",
    });

    stdout(`Notebox listening at ${url} (vault: ${vault.dir})`);
    if (opts.open) {
      openBrowser(url);
    }

    let trayHandle: TrayHandle | null = null;

    await new Promise<void>((resolve) => {
      let shuttingDown = false;
      const shutdown = () => {
        if (shuttingDown) {
          return;
        }
        shuttingDown = true;
        void Promise.allSettled([trayHandle?.close(), watcher.close()]).finally(() => {
          server.close(() => {
            vault.close();
            resolve();
          });
        });
      };

      if (opts.tray) {
        void startTray({
          url,
          port,
          vaultDir: vault.dir,
          onOpen: openBrowser,
          onQuit: shutdown,
          stderr,
        }).then((handle) => {
          trayHandle = handle;
        });
      }

      process.once("SIGINT", shutdown);
      process.once("SIGTERM", shutdown);
    });
  };

  program
    .command("open", { isDefault: true })
    .description("Start the local Notebox server and open the Web UI")
    .option("-p, --port <port>", "Port to listen on", "4242")
    .option("--no-open", "Do not open the browser automatically")
    .option("--no-tray", "Do not show a system tray icon")
    .action(startServer);

  const autostartCmd = program
    .command("autostart")
    .description("Manage launching Notebox in the background on system login");

  autostartCmd
    .command("enable")
    .description("Enable Notebox auto-start on login and start background tray if needed")
    .option("-p, --port <port>", "Port to listen on", "4242")
    .option("--no-start", "Only register autostart without starting the background server now")
    .action(async (opts: { port: string; start: boolean }) => {
      const globals = program.opts<GlobalOpts>();
      const port = Number.parseInt(opts.port, 10);
      if (Number.isNaN(port) || port < 1 || port > 65535) {
        throw new NoteboxError("VALIDATION_ERROR", `Invalid port: ${opts.port}`);
      }
      const vaultDir = globals.dir ? resolveVaultDir(globals.dir) : undefined;
      const status = enableAutostart({ port, vaultDir });
      if (vaultDir) {
        markAutostartPrompted(vaultDir);
      }
      let started = false;
      if (opts.start && !(await isServerRunning(`http://127.0.0.1:${port}`))) {
        spawnDetachedTray({ port, vaultDir });
        started = true;
      }
      stdout(
        globals.json
          ? JSON.stringify({ ...status, started })
          : `Autostart enabled (${status.platform}): ${status.filePath}${started ? " (background service started)" : ""}`,
      );
    });

  autostartCmd
    .command("disable")
    .description("Disable Notebox auto-start on login")
    .action(() => {
      const globals = program.opts<GlobalOpts>();
      const status = disableAutostart();
      stdout(
        globals.json
          ? JSON.stringify(status)
          : `Autostart disabled (${status.platform}): ${status.filePath}`,
      );
    });

  autostartCmd
    .command("status")
    .description("Show Notebox auto-start status")
    .action(() => {
      const globals = program.opts<GlobalOpts>();
      const status = getAutostartStatus();
      stdout(
        globals.json
          ? JSON.stringify(status)
          : `Autostart ${status.enabled ? "enabled" : "disabled"} (${status.platform}): ${status.filePath}`,
      );
    });

  // note commands
  const noteCmd = program.command("note").description("Manage notes");

  noteCmd
    .command("create")
    .description("Create a new note")
    .option("-t, --title <title>", "Note title")
    .option("-b, --body <body>", "Note markdown body (use '-' to read from stdin)")
    .option("-f, --folder <folder>", "Folder path")
    .option(
      "--tag <tag>",
      "Add tag (repeatable)",
      (val: string, acc: string[]) => [...acc, val],
      [],
    )
    .option("--pin", "Pin the note")
    .action(
      async (opts: {
        title?: string;
        body?: string;
        folder?: string;
        tag: string[];
        pin?: boolean;
      }) => {
        const body = opts.body === "-" ? await readStdin() : (opts.body ?? "");
        withVault((vault, globals) => {
          const note = vault.createNote({
            title: opts.title,
            body,
            folder: opts.folder ?? null,
            tags: opts.tag,
            pinned: Boolean(opts.pin),
          });
          stdout(globals.json ? JSON.stringify({ note }) : formatNoteHuman(note));
        });
      },
    );

  noteCmd
    .command("get <id>")
    .description("Read a note by ID")
    .action((id: string) => {
      withVault((vault, globals) => {
        const note = vault.getNote(id);
        stdout(globals.json ? JSON.stringify({ note }) : formatNoteHuman(note));
      });
    });

  noteCmd
    .command("update <id>")
    .description("Update a note")
    .option("-t, --title <title>", "New title")
    .option("-b, --body <body>", "New body (use '-' to read from stdin)")
    .option("-f, --folder <folder>", "Move to folder (empty string for unfiled)")
    .option("--pin", "Pin the note")
    .option("--unpin", "Unpin the note")
    .action(
      async (
        id: string,
        opts: { title?: string; body?: string; folder?: string; pin?: boolean; unpin?: boolean },
      ) => {
        const body = opts.body === "-" ? await readStdin() : opts.body;
        withVault((vault, globals) => {
          const note = vault.updateNote(id, {
            title: opts.title,
            body,
            folder: opts.folder === "" ? null : opts.folder,
            pinned: opts.pin ? true : opts.unpin ? false : undefined,
          });
          stdout(globals.json ? JSON.stringify({ note }) : formatNoteHuman(note));
        });
      },
    );

  noteCmd
    .command("pin <id>")
    .description("Pin a note")
    .action((id: string) => {
      withVault((vault, globals) => {
        const note = vault.pinNote(id);
        stdout(globals.json ? JSON.stringify({ note }) : `Pinned: ${note.title}`);
      });
    });

  noteCmd
    .command("unpin <id>")
    .description("Unpin a note")
    .action((id: string) => {
      withVault((vault, globals) => {
        const note = vault.unpinNote(id);
        stdout(globals.json ? JSON.stringify({ note }) : `Unpinned: ${note.title}`);
      });
    });

  noteCmd
    .command("move <id>")
    .description("Move a note to a folder (omit --folder or pass '' for unfiled)")
    .option("-f, --folder <folder>", "Target folder path")
    .action((id: string, opts: { folder?: string }) => {
      withVault((vault, globals) => {
        const folder = opts.folder === undefined || opts.folder === "" ? null : opts.folder;
        const note = vault.moveNote(id, folder);
        stdout(
          globals.json
            ? JSON.stringify({ note })
            : `Moved ${note.id} to ${note.folder ?? "All Notes"}`,
        );
      });
    });

  noteCmd
    .command("delete <id>")
    .description("Move a note to Trash")
    .action((id: string) => {
      withVault((vault, globals) => {
        const note = vault.deleteNote(id);
        stdout(globals.json ? JSON.stringify({ note }) : `Moved to Trash: ${note.title}`);
      });
    });

  noteCmd
    .command("restore <id>")
    .description("Restore a trashed note")
    .action((id: string) => {
      withVault((vault, globals) => {
        const note = vault.restoreNote(id);
        stdout(globals.json ? JSON.stringify({ note }) : `Restored: ${note.title}`);
      });
    });

  noteCmd
    .command("list")
    .description("List notes")
    .option("-f, --folder <folder>", "Filter by folder")
    .option("--tag <tag>", "Filter by tag")
    .option("--trashed", "Include trashed notes")
    .action((opts: { folder?: string; tag?: string; trashed?: boolean }) => {
      withVault((vault, globals) => {
        const notes = vault.listNotes({
          folder: opts.folder,
          tag: opts.tag,
          includeTrashed: Boolean(opts.trashed),
        });
        stdout(globals.json ? JSON.stringify({ notes }) : formatNoteListHuman(notes));
      });
    });

  noteCmd
    .command("search <query>")
    .description("Full-text search notes")
    .action((query: string) => {
      withVault((vault, globals) => {
        const notes = vault.searchNotes(query);
        stdout(globals.json ? JSON.stringify({ notes }) : formatNoteListHuman(notes));
      });
    });

  // folder commands
  const folderCmd = program.command("folder").description("Manage folders");

  folderCmd
    .command("list")
    .description("List folders")
    .action(() => {
      withVault((vault, globals) => {
        const folders = vault.listFolders();
        stdout(
          globals.json
            ? JSON.stringify({ folders })
            : folders.map((f) => `${f.path} (${f.noteCount})`).join("\n") || "No folders.",
        );
      });
    });

  folderCmd
    .command("create <path>")
    .description("Create a folder (supports nested paths like Work/Projects)")
    .action((folderPath: string) => {
      withVault((vault, globals) => {
        const folder = vault.createFolder(folderPath);
        stdout(globals.json ? JSON.stringify({ folder }) : `Created folder: ${folder.path}`);
      });
    });

  folderCmd
    .command("rename <from> <toName>")
    .description("Rename a folder")
    .action((from: string, toName: string) => {
      withVault((vault, globals) => {
        const folder = vault.renameFolder(from, toName);
        stdout(globals.json ? JSON.stringify({ folder }) : `Renamed folder to: ${folder.path}`);
      });
    });

  folderCmd
    .command("move <from>")
    .description("Move a folder under a new parent (omit --to for root)")
    .option("--to <parent>", "Target parent folder")
    .action((from: string, opts: { to?: string }) => {
      withVault((vault, globals) => {
        const folder = vault.moveFolder(from, opts.to ?? null);
        stdout(globals.json ? JSON.stringify({ folder }) : `Moved folder to: ${folder.path}`);
      });
    });

  folderCmd
    .command("delete <path>")
    .description("Delete a folder and move its notes to Trash")
    .action((folderPath: string) => {
      withVault((vault, globals) => {
        const result = vault.deleteFolder(folderPath);
        stdout(
          globals.json
            ? JSON.stringify(result)
            : `Deleted folder ${folderPath} (${result.movedToTrash} notes moved to Trash)`,
        );
      });
    });

  // tag commands
  const tagCmd = program.command("tag").description("Manage tags");

  tagCmd
    .command("list")
    .description("List all tags")
    .action(() => {
      withVault((vault, globals) => {
        const tags = vault.listTags();
        stdout(
          globals.json
            ? JSON.stringify({ tags })
            : tags.map((t) => `#${t.name} (${t.count})`).join("\n") || "No tags.",
        );
      });
    });

  tagCmd
    .command("add <noteId> <tag>")
    .description("Add a tag to a note")
    .action((noteId: string, tag: string) => {
      withVault((vault, globals) => {
        const note = vault.addTag(noteId, tag);
        stdout(globals.json ? JSON.stringify({ note }) : `Added #${tag} to ${note.title}`);
      });
    });

  tagCmd
    .command("remove <noteId> <tag>")
    .description("Remove a tag from a note")
    .action((noteId: string, tag: string) => {
      withVault((vault, globals) => {
        const note = vault.removeTag(noteId, tag);
        stdout(globals.json ? JSON.stringify({ note }) : `Removed #${tag} from ${note.title}`);
      });
    });

  // attachment commands
  const attachmentCmd = program.command("attachment").description("Manage attachments");

  attachmentCmd
    .command("add <noteId> <filePath>")
    .description("Attach a local file to a note")
    .action((noteId: string, filePath: string) => {
      const resolved = path.resolve(filePath);
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
        throw new NoteboxError("VALIDATION_ERROR", `File not found: ${filePath}`);
      }
      const data = fs.readFileSync(resolved);
      const filename = path.basename(resolved);
      withVault((vault, globals) => {
        const attachment = vault.addAttachment(noteId, filename, data);
        stdout(
          globals.json
            ? JSON.stringify({ attachment })
            : `Attached ${attachment.filename} (${attachment.id})`,
        );
      });
    });

  attachmentCmd
    .command("list <noteId>")
    .description("List attachments on a note")
    .action((noteId: string) => {
      withVault((vault, globals) => {
        const attachments = vault.listAttachments(noteId);
        stdout(
          globals.json
            ? JSON.stringify({ attachments })
            : attachments.map((a) => `${a.id}  ${a.filename} (${a.size} bytes)`).join("\n") ||
                "No attachments.",
        );
      });
    });

  attachmentCmd
    .command("remove <noteId> <attachmentId>")
    .description("Remove an attachment from a note")
    .action((noteId: string, attachmentId: string) => {
      withVault((vault, globals) => {
        vault.removeAttachment(noteId, attachmentId);
        stdout(globals.json ? JSON.stringify({ ok: true }) : `Removed attachment ${attachmentId}`);
      });
    });

  // trash commands
  const trashCmd = program.command("trash").description("Manage Trash");

  trashCmd
    .command("list")
    .description("List trashed notes")
    .action(() => {
      withVault((vault, globals) => {
        const notes = vault.listTrash();
        stdout(globals.json ? JSON.stringify({ notes }) : formatNoteListHuman(notes));
      });
    });

  trashCmd
    .command("restore <id>")
    .description("Restore a note from Trash")
    .action((id: string) => {
      withVault((vault, globals) => {
        const note = vault.restoreNote(id);
        stdout(globals.json ? JSON.stringify({ note }) : `Restored: ${note.title}`);
      });
    });

  trashCmd
    .command("purge <id>")
    .description("Permanently delete a note")
    .action((id: string) => {
      withVault((vault, globals) => {
        vault.purgeNote(id);
        stdout(globals.json ? JSON.stringify({ ok: true }) : `Purged note ${id}`);
      });
    });

  trashCmd
    .command("empty")
    .description("Permanently delete all trashed notes")
    .action(() => {
      withVault((vault, globals) => {
        const result = vault.emptyTrash();
        stdout(
          globals.json
            ? JSON.stringify(result)
            : `Emptied Trash (${result.purgedCount} notes purged)`,
        );
      });
    });

  try {
    await program.parseAsync(["node", "notebox", ...argv]);
    return 0;
  } catch (err) {
    const globals = program.opts<GlobalOpts>();
    if (err instanceof CommanderError) {
      return err.exitCode;
    }
    if (err instanceof NoteboxError) {
      if (globals.json) {
        stderr(JSON.stringify({ error: { code: err.code, message: err.message } }));
      } else {
        stderr(`Error [${err.code}]: ${err.message}`);
      }
      return mapErrorToExitCode(err.code);
    }
    const message = err instanceof Error ? err.message : String(err);
    if (globals.json) {
      stderr(JSON.stringify({ error: { code: "INTERNAL_ERROR", message } }));
    } else {
      stderr(`Error: ${message}`);
    }
    return 1;
  }
}
