import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import matter from "gray-matter";
import { z } from "zod";
import {
  type Attachment,
  type AttachmentWithNote,
  type CreateNoteInput,
  CreateNoteInputSchema,
  type FolderSummary,
  type ListNotesFilter,
  ListNotesFilterSchema,
  type Note,
  NoteFrontmatterSchema,
  type NoteSummary,
  type TagSummary,
  type UpdateNoteInput,
  UpdateNoteInputSchema,
} from "../shared/schemas.js";
import { deriveNoteTitle, makeSnippet } from "../shared/title.js";
import { NoteboxError } from "./errors.js";

const META_DIR = ".meta";
const ATTACHMENTS_DIR = "attachments";
const TRASH_DIR = "trash";
const DB_FILENAME = "index.db";
const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const NoteRowSchema = z.object({
  id: z.string(),
  title: z.string(),
  folder: z.string().nullable(),
  tags: z.string(),
  pinned: z.number(),
  snippet: z.string(),
  attachment_count: z.number().default(0),
  created_at: z.string(),
  updated_at: z.string(),
  trashed_at: z.string().nullable(),
});

const AttachmentRowSchema = z.object({
  id: z.string(),
  note_id: z.string(),
  filename: z.string(),
  mime_type: z.string(),
  size: z.number(),
  created_at: z.string(),
});

const TagsArraySchema = z.array(z.string());

export type OpenVaultOptions = {
  now?: () => Date;
};

export type AttachmentFileResult = {
  attachment: Attachment;
  filePath: string;
};

export type Vault = {
  readonly dir: string;
  createNote(input: CreateNoteInput): Note;
  getNote(id: string): Note;
  updateNote(id: string, input: UpdateNoteInput): Note;
  pinNote(id: string): Note;
  unpinNote(id: string): Note;
  moveNote(id: string, folder: string | null): Note;
  deleteNote(id: string): Note;
  restoreNote(id: string): Note;
  purgeNote(id: string): void;
  listNotes(filter?: ListNotesFilter): NoteSummary[];
  searchNotes(query: string): NoteSummary[];

  listFolders(): FolderSummary[];
  createFolder(folderPath: string): FolderSummary;
  renameFolder(fromPath: string, toName: string): FolderSummary;
  moveFolder(fromPath: string, toParent: string | null): FolderSummary;
  deleteFolder(folderPath: string): { movedToTrash: number };

  listTags(): TagSummary[];
  addTag(noteId: string, tag: string): Note;
  removeTag(noteId: string, tag: string): Note;

  addAttachment(noteId: string, filename: string, data: Uint8Array, mimeType?: string): Attachment;
  listAttachments(noteId: string): Attachment[];
  listAllAttachments(): AttachmentWithNote[];
  removeAttachment(noteId: string, attachmentId: string): void;
  getAttachmentFile(attachmentId: string): AttachmentFileResult;

  listTrash(): NoteSummary[];
  emptyTrash(): { purgedCount: number };
  purgeExpiredTrash(): { purgedCount: number };

  reconcile(): { changed: boolean };
  close(): void;
};

function normalizeFolder(folder: string | null | undefined): string | null {
  if (folder === undefined || folder === null) {
    return null;
  }
  const trimmed = folder.replace(/^\/+|\/+$/g, "").trim();
  if (trimmed === "") {
    return null;
  }
  const segments = trimmed.split("/");
  for (const segment of segments) {
    if (
      segment === "" ||
      segment === "." ||
      segment === ".." ||
      segment === META_DIR ||
      segment.includes("\\")
    ) {
      throw new NoteboxError("VALIDATION_ERROR", `Invalid folder path: ${folder}`);
    }
  }
  return segments.join("/");
}

function normalizeRequiredFolder(folder: string): string {
  const normalized = normalizeFolder(folder);
  if (normalized === null) {
    throw new NoteboxError("VALIDATION_ERROR", "Folder path cannot be empty");
  }
  return normalized;
}

function normalizeTag(tag: string): string {
  const cleaned = tag.replace(/^#+/, "").trim();
  if (cleaned === "" || /\s/.test(cleaned)) {
    throw new NoteboxError("VALIDATION_ERROR", `Invalid tag: ${tag}`);
  }
  return cleaned;
}

function normalizeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const tag of tags) {
    const cleaned = normalizeTag(tag);
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  }
  return result;
}

function assertValidId(id: string, kind: "note" | "attachment"): void {
  if (
    id.trim() === "" ||
    id.includes("/") ||
    id.includes("\\") ||
    id.includes("..") ||
    id.startsWith(".")
  ) {
    throw new NoteboxError("VALIDATION_ERROR", `Invalid ${kind} id: ${id}`);
  }
}

function sanitizeFilename(filename: string): string {
  const base = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, "_");
  if (base === "" || base === "." || base === "..") {
    return "attachment";
  }
  return base;
}

function guessMimeType(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  const map: Record<string, string> = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".pdf": "application/pdf",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
    ".json": "application/json; charset=utf-8",
  };
  return map[ext] ?? "application/octet-stream";
}

function resolveNotePath(
  vaultDir: string,
  id: string,
  folder: string | null,
  trashedAt: string | null,
): string {
  if (trashedAt !== null) {
    return path.join(vaultDir, META_DIR, TRASH_DIR, `${id}.md`);
  }
  if (folder !== null) {
    return path.join(vaultDir, ...folder.split("/"), `${id}.md`);
  }
  return path.join(vaultDir, `${id}.md`);
}

function buildFtsMatchQuery(rawQuery: string): string | null {
  const tokens = rawQuery
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/"/g, "").trim())
    .filter((t) => t.length > 0);
  if (tokens.length === 0) {
    return null;
  }
  return tokens.map((t) => `"${t}"*`).join(" ");
}

function initSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      folder TEXT,
      tags TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0,
      snippet TEXT NOT NULL DEFAULT '',
      attachment_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      trashed_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_notes_pinned_updated
      ON notes (pinned DESC, updated_at DESC);

    CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY,
      note_id TEXT NOT NULL,
      filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_attachments_note_id
      ON attachments (note_id);
  `);

  const columns = db.prepare("PRAGMA table_info(notes)").all() as Array<{ name: string }>;
  const hasAttachmentCount = columns.some((c) => c.name === "attachment_count");
  if (!hasAttachmentCount) {
    db.exec("ALTER TABLE notes ADD COLUMN attachment_count INTEGER NOT NULL DEFAULT 0;");
  }

  const ftsInfo = db.prepare("PRAGMA table_info(notes_fts)").all() as Array<{ name: string }>;
  const hasTagsCol = ftsInfo.some((c) => c.name === "tags");
  if (ftsInfo.length === 0 || !hasTagsCol) {
    db.exec(`
      DROP TABLE IF EXISTS notes_fts;
      CREATE VIRTUAL TABLE notes_fts USING fts5(
        id UNINDEXED,
        title,
        body,
        tags
      );
    `);
  }
}

function rowToSummary(row: z.infer<typeof NoteRowSchema>): NoteSummary {
  const parsedTags = TagsArraySchema.safeParse(JSON.parse(row.tags));
  return {
    id: row.id,
    title: row.title,
    folder: row.folder,
    tags: parsedTags.success ? parsedTags.data : [],
    pinned: row.pinned === 1,
    snippet: row.snippet,
    attachmentCount: row.attachment_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    trashedAt: row.trashed_at,
  };
}

function rowToAttachment(row: z.infer<typeof AttachmentRowSchema>): Attachment {
  return {
    id: row.id,
    noteId: row.note_id,
    filename: row.filename,
    mimeType: row.mime_type,
    size: row.size,
    createdAt: row.created_at,
    url: `/api/attachments/${encodeURIComponent(row.id)}/${encodeURIComponent(row.filename)}`,
  };
}

function collectFolderDirs(rootDir: string, prefix = ""): string[] {
  const results: string[] = [];
  if (!fs.existsSync(rootDir)) {
    return results;
  }
  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    if (entry.name === META_DIR || entry.name.startsWith(".")) {
      continue;
    }
    const relPath = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    results.push(relPath);
    results.push(...collectFolderDirs(path.join(rootDir, entry.name), relPath));
  }
  return results;
}

export function openVault(dir: string, options?: OpenVaultOptions): Vault {
  const vaultDir = path.resolve(dir);
  const metaDir = path.join(vaultDir, META_DIR);
  const attachmentsDir = path.join(metaDir, ATTACHMENTS_DIR);
  const trashDir = path.join(metaDir, TRASH_DIR);

  fs.mkdirSync(attachmentsDir, { recursive: true });
  fs.mkdirSync(trashDir, { recursive: true });

  const dbPath = path.join(metaDir, DB_FILENAME);
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  db.pragma("foreign_keys = ON");
  initSchema(db);

  const now = options?.now ?? (() => new Date());

  const insertNoteStmt = db.prepare(`
    INSERT INTO notes (id, title, folder, tags, pinned, snippet, attachment_count, created_at, updated_at, trashed_at)
    VALUES (@id, @title, @folder, @tags, @pinned, @snippet, @attachmentCount, @createdAt, @updatedAt, @trashedAt)
  `);

  const updateNoteStmt = db.prepare(`
    UPDATE notes
    SET title = @title,
        folder = @folder,
        tags = @tags,
        pinned = @pinned,
        snippet = @snippet,
        updated_at = @updatedAt,
        trashed_at = @trashedAt
    WHERE id = @id
  `);

  const deleteNoteRowStmt = db.prepare("DELETE FROM notes WHERE id = ?");
  const insertFtsStmt = db.prepare(`
    INSERT INTO notes_fts (id, title, body, tags)
    VALUES (@id, @title, @body, @tags)
  `);
  const deleteFtsStmt = db.prepare("DELETE FROM notes_fts WHERE id = ?");

  const selectNoteStmt = db.prepare(`
    SELECT id, title, folder, tags, pinned, snippet, attachment_count, created_at, updated_at, trashed_at
    FROM notes
    WHERE id = ?
  `);

  const updateAttachmentCountStmt = db.prepare(`
    UPDATE notes
    SET attachment_count = (SELECT COUNT(*) FROM attachments WHERE note_id = ?)
    WHERE id = ?
  `);

  function writeNoteFile(
    id: string,
    folder: string | null,
    trashedAt: string | null,
    frontmatter: {
      title: string;
      tags: string[];
      pinned: boolean;
      createdAt: string;
      updatedAt: string;
      trashedAt: string | null;
    },
    body: string,
  ): void {
    const filePath = resolveNotePath(vaultDir, id, folder, trashedAt);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const fileContent = matter.stringify(body, frontmatter);
    fs.writeFileSync(filePath, fileContent, "utf8");
  }

  function readNoteFromDisk(summary: NoteSummary): Note {
    const filePath = resolveNotePath(vaultDir, summary.id, summary.folder, summary.trashedAt);
    if (!fs.existsSync(filePath)) {
      throw new NoteboxError("NOTE_NOT_FOUND", `Note file missing on disk: ${summary.id}`);
    }
    const rawFile = fs.readFileSync(filePath, "utf8");
    const parsedFile = matter(rawFile);
    const fmResult = NoteFrontmatterSchema.safeParse(parsedFile.data);
    if (!fmResult.success) {
      throw new NoteboxError(
        "VALIDATION_ERROR",
        `Invalid frontmatter in ${summary.id}.md: ${fmResult.error.message}`,
      );
    }
    const fm = fmResult.data;
    const body = parsedFile.content.replace(/^\n/, "").replace(/\n$/, "");
    return {
      id: summary.id,
      title: fm.title,
      folder: summary.folder,
      tags: fm.tags,
      pinned: fm.pinned,
      snippet: makeSnippet(body),
      attachmentCount: summary.attachmentCount,
      createdAt: fm.createdAt,
      updatedAt: fm.updatedAt,
      trashedAt: fm.trashedAt,
      body,
    };
  }

  function getNoteRow(id: string): NoteSummary {
    assertValidId(id, "note");
    const rawRow = selectNoteStmt.get(id);
    if (rawRow === undefined) {
      throw new NoteboxError("NOTE_NOT_FOUND", `Note not found: ${id}`);
    }
    return rowToSummary(NoteRowSchema.parse(rawRow));
  }

  function purgeNoteInternal(id: string): void {
    const summary = getNoteRow(id);
    const filePath = resolveNotePath(vaultDir, summary.id, summary.folder, summary.trashedAt);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }

    const attachmentRows = db
      .prepare(
        "SELECT id, note_id, filename, mime_type, size, created_at FROM attachments WHERE note_id = ?",
      )
      .all(id)
      .map((r) => AttachmentRowSchema.parse(r));

    for (const att of attachmentRows) {
      const attPath = path.join(attachmentsDir, `${att.id}_${att.filename}`);
      if (fs.existsSync(attPath)) {
        fs.unlinkSync(attPath);
      }
    }

    const tx = db.transaction(() => {
      db.prepare("DELETE FROM attachments WHERE note_id = ?").run(id);
      deleteFtsStmt.run(id);
      deleteNoteRowStmt.run(id);
    });
    tx();
  }

  function trashNoteInternal(id: string, timestamp: string): Note {
    const existing = readNoteFromDisk(getNoteRow(id));
    if (existing.trashedAt !== null) {
      return existing;
    }
    const oldPath = resolveNotePath(vaultDir, existing.id, existing.folder, null);
    const frontmatter = {
      title: existing.title,
      tags: existing.tags,
      pinned: false,
      createdAt: existing.createdAt,
      updatedAt: timestamp,
      trashedAt: timestamp,
    };
    writeNoteFile(existing.id, existing.folder, timestamp, frontmatter, existing.body);
    if (fs.existsSync(oldPath)) {
      fs.unlinkSync(oldPath);
    }

    const tx = db.transaction(() => {
      updateNoteStmt.run({
        id: existing.id,
        title: existing.title,
        folder: existing.folder,
        tags: JSON.stringify(existing.tags),
        pinned: 0,
        snippet: existing.snippet,
        updatedAt: timestamp,
        trashedAt: timestamp,
      });
      deleteFtsStmt.run(existing.id);
    });
    tx();

    return {
      ...existing,
      pinned: false,
      updatedAt: timestamp,
      trashedAt: timestamp,
    };
  }

  function purgeExpiredTrashInternal(): { purgedCount: number } {
    const cutoffMs = now().getTime() - TRASH_RETENTION_MS;
    const trashedRows = db
      .prepare(
        "SELECT id, title, folder, tags, pinned, snippet, attachment_count, created_at, updated_at, trashed_at FROM notes WHERE trashed_at IS NOT NULL",
      )
      .all()
      .map((r) => NoteRowSchema.parse(r));

    let purgedCount = 0;
    for (const row of trashedRows) {
      if (row.trashed_at === null) {
        continue;
      }
      const trashedMs = new Date(row.trashed_at).getTime();
      if (!Number.isNaN(trashedMs) && trashedMs <= cutoffMs) {
        purgeNoteInternal(row.id);
        purgedCount += 1;
      }
    }
    return { purgedCount };
  }

  const vault: Vault = {
    dir: vaultDir,

    createNote(rawInput: CreateNoteInput): Note {
      const parsed = CreateNoteInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        throw new NoteboxError("VALIDATION_ERROR", parsed.error.message);
      }
      const input = parsed.data;
      const folder = normalizeFolder(input.folder);
      const id = randomUUID();
      const timestamp = now().toISOString();
      const body = input.body;
      const title =
        input.title !== undefined && input.title.trim() !== ""
          ? input.title
          : deriveNoteTitle(body);
      const tags = normalizeTags(input.tags ?? []);
      const pinned = input.pinned ?? false;
      const snippet = makeSnippet(body);

      const frontmatter = {
        title,
        tags,
        pinned,
        createdAt: timestamp,
        updatedAt: timestamp,
        trashedAt: null,
      };

      writeNoteFile(id, folder, null, frontmatter, body);

      const insertTx = db.transaction(() => {
        insertNoteStmt.run({
          id,
          title,
          folder,
          tags: JSON.stringify(tags),
          pinned: pinned ? 1 : 0,
          snippet,
          attachmentCount: 0,
          createdAt: timestamp,
          updatedAt: timestamp,
          trashedAt: null,
        });
        insertFtsStmt.run({ id, title, body, tags: tags.join(" ") });
      });
      insertTx();

      return {
        id,
        title,
        folder,
        tags,
        pinned,
        snippet,
        attachmentCount: 0,
        createdAt: timestamp,
        updatedAt: timestamp,
        trashedAt: null,
        body,
      };
    },

    getNote(id: string): Note {
      const summary = getNoteRow(id);
      return readNoteFromDisk(summary);
    },

    updateNote(id: string, rawInput: UpdateNoteInput): Note {
      const parsed = UpdateNoteInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        throw new NoteboxError("VALIDATION_ERROR", parsed.error.message);
      }
      const input = parsed.data;
      const existing = readNoteFromDisk(getNoteRow(id));
      if (existing.trashedAt !== null) {
        throw new NoteboxError("CONFLICT", `Cannot edit trashed note: ${id}`);
      }

      const nextBody = input.body !== undefined ? input.body : existing.body;
      const nextTitle =
        input.title !== undefined
          ? input.title.trim() === ""
            ? deriveNoteTitle(nextBody)
            : input.title
          : existing.title;
      const nextFolder =
        input.folder !== undefined ? normalizeFolder(input.folder) : existing.folder;
      const nextTags = input.tags !== undefined ? normalizeTags(input.tags) : existing.tags;
      const nextPinned = input.pinned !== undefined ? input.pinned : existing.pinned;
      const nextSnippet = makeSnippet(nextBody);
      const timestamp = now().toISOString();

      const oldPath = resolveNotePath(vaultDir, existing.id, existing.folder, null);
      const newPath = resolveNotePath(vaultDir, existing.id, nextFolder, null);

      const frontmatter = {
        title: nextTitle,
        tags: nextTags,
        pinned: nextPinned,
        createdAt: existing.createdAt,
        updatedAt: timestamp,
        trashedAt: null,
      };

      writeNoteFile(existing.id, nextFolder, null, frontmatter, nextBody);
      if (oldPath !== newPath && fs.existsSync(oldPath)) {
        fs.unlinkSync(oldPath);
      }

      const tx = db.transaction(() => {
        updateNoteStmt.run({
          id: existing.id,
          title: nextTitle,
          folder: nextFolder,
          tags: JSON.stringify(nextTags),
          pinned: nextPinned ? 1 : 0,
          snippet: nextSnippet,
          updatedAt: timestamp,
          trashedAt: null,
        });
        deleteFtsStmt.run(existing.id);
        insertFtsStmt.run({
          id: existing.id,
          title: nextTitle,
          body: nextBody,
          tags: nextTags.join(" "),
        });
      });
      tx();

      return {
        ...existing,
        title: nextTitle,
        folder: nextFolder,
        tags: nextTags,
        pinned: nextPinned,
        snippet: nextSnippet,
        updatedAt: timestamp,
        body: nextBody,
      };
    },

    pinNote(id: string): Note {
      return vault.updateNote(id, { pinned: true });
    },

    unpinNote(id: string): Note {
      return vault.updateNote(id, { pinned: false });
    },

    moveNote(id: string, folder: string | null): Note {
      return vault.updateNote(id, { folder });
    },

    deleteNote(id: string): Note {
      return trashNoteInternal(id, now().toISOString());
    },

    restoreNote(id: string): Note {
      const existing = readNoteFromDisk(getNoteRow(id));
      if (existing.trashedAt === null) {
        return existing;
      }
      const oldPath = resolveNotePath(vaultDir, existing.id, existing.folder, existing.trashedAt);
      const targetFolder =
        existing.folder !== null &&
        fs.existsSync(path.join(vaultDir, ...existing.folder.split("/")))
          ? existing.folder
          : null;
      const timestamp = now().toISOString();

      const frontmatter = {
        title: existing.title,
        tags: existing.tags,
        pinned: existing.pinned,
        createdAt: existing.createdAt,
        updatedAt: timestamp,
        trashedAt: null,
      };

      writeNoteFile(existing.id, targetFolder, null, frontmatter, existing.body);
      if (fs.existsSync(oldPath)) {
        fs.unlinkSync(oldPath);
      }

      const tx = db.transaction(() => {
        updateNoteStmt.run({
          id: existing.id,
          title: existing.title,
          folder: targetFolder,
          tags: JSON.stringify(existing.tags),
          pinned: existing.pinned ? 1 : 0,
          snippet: existing.snippet,
          updatedAt: timestamp,
          trashedAt: null,
        });
        deleteFtsStmt.run(existing.id);
        insertFtsStmt.run({
          id: existing.id,
          title: existing.title,
          body: existing.body,
          tags: existing.tags.join(" "),
        });
      });
      tx();

      return {
        ...existing,
        folder: targetFolder,
        updatedAt: timestamp,
        trashedAt: null,
      };
    },

    purgeNote(id: string): void {
      purgeNoteInternal(id);
    },

    listNotes(rawFilter?: ListNotesFilter): NoteSummary[] {
      const parsed = ListNotesFilterSchema.safeParse(rawFilter ?? {});
      if (!parsed.success) {
        throw new NoteboxError("VALIDATION_ERROR", parsed.error.message);
      }
      const filter = parsed.data;

      if (filter.query !== undefined && filter.query.trim() !== "") {
        return vault.searchNotes(filter.query);
      }

      const conditions: string[] = [];
      const params: unknown[] = [];

      if (filter.onlyTrashed) {
        conditions.push("trashed_at IS NOT NULL");
      } else if (!filter.includeTrashed) {
        conditions.push("trashed_at IS NULL");
      }

      if (filter.folder !== undefined) {
        const normalized = normalizeFolder(filter.folder);
        if (normalized === null) {
          conditions.push("folder IS NULL");
        } else {
          conditions.push("(folder = ? OR folder LIKE ?)");
          params.push(normalized, `${normalized}/%`);
        }
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
      const sql = `
        SELECT id, title, folder, tags, pinned, snippet, attachment_count, created_at, updated_at, trashed_at
        FROM notes
        ${whereClause}
        ORDER BY pinned DESC, updated_at DESC
      `;
      const rawRows = db.prepare(sql).all(...params);
      const summaries = rawRows.map((raw) => rowToSummary(NoteRowSchema.parse(raw)));

      if (filter.tag !== undefined) {
        const targetTag = normalizeTag(filter.tag);
        return summaries.filter((note) => note.tags.includes(targetTag));
      }

      return summaries;
    },

    searchNotes(query: string): NoteSummary[] {
      const matchExpr = buildFtsMatchQuery(query);
      if (matchExpr === null) {
        return vault.listNotes();
      }
      const sql = `
        SELECT n.id, n.title, n.folder, n.tags, n.pinned, n.snippet, n.attachment_count, n.created_at, n.updated_at, n.trashed_at
        FROM notes_fts f
        JOIN notes n ON n.id = f.id
        WHERE notes_fts MATCH ? AND n.trashed_at IS NULL
        ORDER BY n.pinned DESC, bm25(notes_fts), n.updated_at DESC
      `;
      const rawRows = db.prepare(sql).all(matchExpr);
      return rawRows.map((raw) => rowToSummary(NoteRowSchema.parse(raw)));
    },

    listFolders(): FolderSummary[] {
      const folderPaths = collectFolderDirs(vaultDir).sort((a, b) => a.localeCompare(b));
      const counts = db
        .prepare(
          "SELECT folder, COUNT(*) AS count FROM notes WHERE trashed_at IS NULL AND folder IS NOT NULL GROUP BY folder",
        )
        .all() as Array<{ folder: string; count: number }>;
      const countMap = new Map<string, number>(counts.map((c) => [c.folder, c.count]));

      return folderPaths.map((folderPath) => {
        const segments = folderPath.split("/");
        const name = segments[segments.length - 1] ?? folderPath;
        const parent = segments.length > 1 ? segments.slice(0, -1).join("/") : null;
        return {
          path: folderPath,
          name,
          parent,
          noteCount: countMap.get(folderPath) ?? 0,
        };
      });
    },

    createFolder(folderPath: string): FolderSummary {
      const normalized = normalizeRequiredFolder(folderPath);
      const absPath = path.join(vaultDir, ...normalized.split("/"));
      fs.mkdirSync(absPath, { recursive: true });
      const segments = normalized.split("/");
      const name = segments[segments.length - 1] ?? normalized;
      const parent = segments.length > 1 ? segments.slice(0, -1).join("/") : null;
      return {
        path: normalized,
        name,
        parent,
        noteCount: 0,
      };
    },

    renameFolder(fromPath: string, toName: string): FolderSummary {
      const from = normalizeRequiredFolder(fromPath);
      const cleanName = toName.trim();
      if (
        cleanName === "" ||
        cleanName.includes("/") ||
        cleanName.includes("\\") ||
        cleanName === "." ||
        cleanName === ".." ||
        cleanName === META_DIR
      ) {
        throw new NoteboxError("VALIDATION_ERROR", `Invalid folder name: ${toName}`);
      }
      const fromAbs = path.join(vaultDir, ...from.split("/"));
      if (!fs.existsSync(fromAbs) || !fs.statSync(fromAbs).isDirectory()) {
        throw new NoteboxError("FOLDER_NOT_FOUND", `Folder not found: ${from}`);
      }
      const segments = from.split("/");
      const parent = segments.length > 1 ? segments.slice(0, -1).join("/") : null;
      const to = parent !== null ? `${parent}/${cleanName}` : cleanName;
      if (to === from) {
        return { path: to, name: cleanName, parent, noteCount: 0 };
      }
      const toAbs = path.join(vaultDir, ...to.split("/"));
      if (fs.existsSync(toAbs)) {
        throw new NoteboxError("CONFLICT", `Folder already exists: ${to}`);
      }

      fs.renameSync(fromAbs, toAbs);

      const tx = db.transaction(() => {
        db.prepare("UPDATE notes SET folder = ? WHERE folder = ?").run(to, from);
        const childRows = db
          .prepare("SELECT id, folder FROM notes WHERE folder LIKE ?")
          .all(`${from}/%`) as Array<{ id: string; folder: string }>;
        for (const row of childRows) {
          const nextFolder = `${to}${row.folder.slice(from.length)}`;
          db.prepare("UPDATE notes SET folder = ? WHERE id = ?").run(nextFolder, row.id);
        }
      });
      tx();

      const countRow = db
        .prepare("SELECT COUNT(*) AS count FROM notes WHERE folder = ? AND trashed_at IS NULL")
        .get(to) as { count: number };

      return {
        path: to,
        name: cleanName,
        parent,
        noteCount: countRow.count,
      };
    },

    moveFolder(fromPath: string, toParent: string | null): FolderSummary {
      const from = normalizeRequiredFolder(fromPath);
      const targetParent = normalizeFolder(toParent);
      if (targetParent === from || targetParent?.startsWith(`${from}/`)) {
        throw new NoteboxError(
          "VALIDATION_ERROR",
          `Cannot move folder "${from}" into itself or its descendant "${targetParent}"`,
        );
      }

      const fromAbs = path.join(vaultDir, ...from.split("/"));
      if (!fs.existsSync(fromAbs) || !fs.statSync(fromAbs).isDirectory()) {
        throw new NoteboxError("FOLDER_NOT_FOUND", `Folder not found: ${from}`);
      }

      const segments = from.split("/");
      const name = segments[segments.length - 1] ?? from;
      const to = targetParent !== null ? `${targetParent}/${name}` : name;
      if (to === from) {
        return { path: to, name, parent: targetParent, noteCount: 0 };
      }

      const toAbs = path.join(vaultDir, ...to.split("/"));
      if (fs.existsSync(toAbs)) {
        throw new NoteboxError("CONFLICT", `Target folder already exists: ${to}`);
      }
      if (targetParent !== null) {
        fs.mkdirSync(path.join(vaultDir, ...targetParent.split("/")), { recursive: true });
      }
      fs.renameSync(fromAbs, toAbs);

      const tx = db.transaction(() => {
        db.prepare("UPDATE notes SET folder = ? WHERE folder = ?").run(to, from);
        const childRows = db
          .prepare("SELECT id, folder FROM notes WHERE folder LIKE ?")
          .all(`${from}/%`) as Array<{ id: string; folder: string }>;
        for (const row of childRows) {
          const nextFolder = `${to}${row.folder.slice(from.length)}`;
          db.prepare("UPDATE notes SET folder = ? WHERE id = ?").run(nextFolder, row.id);
        }
      });
      tx();

      const countRow = db
        .prepare("SELECT COUNT(*) AS count FROM notes WHERE folder = ? AND trashed_at IS NULL")
        .get(to) as { count: number };

      return {
        path: to,
        name,
        parent: targetParent,
        noteCount: countRow.count,
      };
    },

    deleteFolder(folderPath: string): { movedToTrash: number } {
      const target = normalizeRequiredFolder(folderPath);
      const absPath = path.join(vaultDir, ...target.split("/"));
      if (!fs.existsSync(absPath) || !fs.statSync(absPath).isDirectory()) {
        throw new NoteboxError("FOLDER_NOT_FOUND", `Folder not found: ${target}`);
      }

      const matchingNotes = db
        .prepare("SELECT id FROM notes WHERE trashed_at IS NULL AND (folder = ? OR folder LIKE ?)")
        .all(target, `${target}/%`) as Array<{ id: string }>;

      const timestamp = now().toISOString();
      for (const row of matchingNotes) {
        trashNoteInternal(row.id, timestamp);
      }

      fs.rmSync(absPath, { recursive: true, force: true });
      return { movedToTrash: matchingNotes.length };
    },

    listTags(): TagSummary[] {
      const rows = db.prepare("SELECT tags FROM notes WHERE trashed_at IS NULL").all() as Array<{
        tags: string;
      }>;
      const counts = new Map<string, number>();
      for (const row of rows) {
        const parsed = TagsArraySchema.safeParse(JSON.parse(row.tags));
        if (!parsed.success) {
          continue;
        }
        for (const tag of parsed.data) {
          counts.set(tag, (counts.get(tag) ?? 0) + 1);
        }
      }
      return Array.from(counts.entries())
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },

    addTag(noteId: string, tag: string): Note {
      const cleaned = normalizeTag(tag);
      const note = vault.getNote(noteId);
      if (note.tags.includes(cleaned)) {
        return note;
      }
      return vault.updateNote(noteId, { tags: [...note.tags, cleaned] });
    },

    removeTag(noteId: string, tag: string): Note {
      const cleaned = normalizeTag(tag);
      const note = vault.getNote(noteId);
      if (!note.tags.includes(cleaned)) {
        return note;
      }
      return vault.updateNote(noteId, {
        tags: note.tags.filter((t) => t !== cleaned),
      });
    },

    addAttachment(
      noteId: string,
      filename: string,
      data: Uint8Array,
      mimeType?: string,
    ): Attachment {
      const note = getNoteRow(noteId);
      const id = randomUUID();
      const safeName = sanitizeFilename(filename);
      const resolvedMime = mimeType && mimeType !== "" ? mimeType : guessMimeType(safeName);
      const timestamp = now().toISOString();
      const destPath = path.join(attachmentsDir, `${id}_${safeName}`);
      fs.writeFileSync(destPath, data);

      const tx = db.transaction(() => {
        db.prepare(
          `INSERT INTO attachments (id, note_id, filename, mime_type, size, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).run(id, note.id, safeName, resolvedMime, data.byteLength, timestamp);
        updateAttachmentCountStmt.run(note.id, note.id);
      });
      tx();

      return {
        id,
        noteId: note.id,
        filename: safeName,
        mimeType: resolvedMime,
        size: data.byteLength,
        createdAt: timestamp,
        url: `/api/attachments/${encodeURIComponent(id)}/${encodeURIComponent(safeName)}`,
      };
    },

    listAttachments(noteId: string): Attachment[] {
      getNoteRow(noteId);
      const rows = db
        .prepare(
          "SELECT id, note_id, filename, mime_type, size, created_at FROM attachments WHERE note_id = ? ORDER BY created_at ASC",
        )
        .all(noteId);
      return rows.map((r) => rowToAttachment(AttachmentRowSchema.parse(r)));
    },

    listAllAttachments(): AttachmentWithNote[] {
      const rows = db
        .prepare(
          `SELECT a.id, a.note_id, a.filename, a.mime_type, a.size, a.created_at, n.title AS note_title
           FROM attachments a
           JOIN notes n ON n.id = a.note_id
           WHERE n.trashed_at IS NULL
           ORDER BY a.created_at DESC`,
        )
        .all() as Array<z.infer<typeof AttachmentRowSchema> & { note_title: string }>;
      return rows.map((r) => ({
        ...rowToAttachment(AttachmentRowSchema.parse(r)),
        noteTitle: r.note_title,
      }));
    },

    removeAttachment(noteId: string, attachmentId: string): void {
      assertValidId(attachmentId, "attachment");
      getNoteRow(noteId);
      const raw = db
        .prepare(
          "SELECT id, note_id, filename, mime_type, size, created_at FROM attachments WHERE id = ? AND note_id = ?",
        )
        .get(attachmentId, noteId);
      if (raw === undefined) {
        throw new NoteboxError("ATTACHMENT_NOT_FOUND", `Attachment not found: ${attachmentId}`);
      }
      const row = AttachmentRowSchema.parse(raw);
      const filePath = path.join(attachmentsDir, `${row.id}_${row.filename}`);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
      const tx = db.transaction(() => {
        db.prepare("DELETE FROM attachments WHERE id = ?").run(attachmentId);
        updateAttachmentCountStmt.run(noteId, noteId);
      });
      tx();
    },

    getAttachmentFile(attachmentId: string): AttachmentFileResult {
      assertValidId(attachmentId, "attachment");
      const raw = db
        .prepare(
          "SELECT id, note_id, filename, mime_type, size, created_at FROM attachments WHERE id = ?",
        )
        .get(attachmentId);
      if (raw === undefined) {
        throw new NoteboxError("ATTACHMENT_NOT_FOUND", `Attachment not found: ${attachmentId}`);
      }
      const row = AttachmentRowSchema.parse(raw);
      const filePath = path.join(attachmentsDir, `${row.id}_${row.filename}`);
      if (!fs.existsSync(filePath)) {
        throw new NoteboxError("ATTACHMENT_NOT_FOUND", `Attachment file missing: ${attachmentId}`);
      }
      return {
        attachment: rowToAttachment(row),
        filePath,
      };
    },

    listTrash(): NoteSummary[] {
      purgeExpiredTrashInternal();
      return vault.listNotes({ onlyTrashed: true });
    },

    emptyTrash(): { purgedCount: number } {
      const trashed = db
        .prepare("SELECT id FROM notes WHERE trashed_at IS NOT NULL")
        .all() as Array<{ id: string }>;
      for (const row of trashed) {
        purgeNoteInternal(row.id);
      }
      return { purgedCount: trashed.length };
    },

    purgeExpiredTrash(): { purgedCount: number } {
      return purgeExpiredTrashInternal();
    },

    reconcile(): { changed: boolean } {
      const diskNotes = new Map<
        string,
        {
          id: string;
          folder: string | null;
          trashed: boolean;
          filePath: string;
        }
      >();

      function scanDir(dirPath: string, folderPrefix: string | null, trashed: boolean): void {
        if (!fs.existsSync(dirPath)) {
          return;
        }
        const entries = fs.readdirSync(dirPath, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.name.startsWith(".")) {
            continue;
          }
          const full = path.join(dirPath, entry.name);
          if (entry.isDirectory()) {
            if (!trashed) {
              const nextFolder = folderPrefix ? `${folderPrefix}/${entry.name}` : entry.name;
              scanDir(full, nextFolder, false);
            }
          } else if (entry.isFile() && entry.name.endsWith(".md")) {
            const id = entry.name.slice(0, -3);
            diskNotes.set(id, { id, folder: folderPrefix, trashed, filePath: full });
          }
        }
      }

      scanDir(vaultDir, null, false);
      scanDir(trashDir, null, true);

      const existingRows = db
        .prepare(
          "SELECT id, title, folder, tags, pinned, snippet, updated_at, trashed_at FROM notes",
        )
        .all() as Array<{
        id: string;
        title: string;
        folder: string | null;
        tags: string;
        pinned: number;
        snippet: string;
        updated_at: string;
        trashed_at: string | null;
      }>;
      const existingMap = new Map(existingRows.map((r) => [r.id, r]));

      let changed = false;

      const tx = db.transaction(() => {
        for (const row of existingRows) {
          if (!diskNotes.has(row.id)) {
            deleteFtsStmt.run(row.id);
            deleteNoteRowStmt.run(row.id);
            changed = true;
          }
        }

        for (const [id, disk] of diskNotes) {
          const rawFile = fs.readFileSync(disk.filePath, "utf8");
          const parsedFile = matter(rawFile);
          const fmResult = NoteFrontmatterSchema.safeParse(parsedFile.data);
          if (!fmResult.success) {
            continue;
          }
          const fm = fmResult.data;
          const body = parsedFile.content.replace(/^\n/, "").replace(/\n$/, "");
          const snippet = makeSnippet(body);
          const tagsJson = JSON.stringify(fm.tags);
          const trashedAt = disk.trashed ? (fm.trashedAt ?? now().toISOString()) : null;
          const prev = existingMap.get(id);

          if (!prev) {
            insertNoteStmt.run({
              id,
              title: fm.title,
              folder: disk.folder,
              tags: tagsJson,
              pinned: fm.pinned ? 1 : 0,
              snippet,
              attachmentCount: 0,
              createdAt: fm.createdAt,
              updatedAt: fm.updatedAt,
              trashedAt,
            });
            if (trashedAt === null) {
              insertFtsStmt.run({ id, title: fm.title, body, tags: fm.tags.join(" ") });
            }
            changed = true;
          } else if (
            prev.title !== fm.title ||
            prev.folder !== disk.folder ||
            prev.tags !== tagsJson ||
            (prev.pinned === 1) !== fm.pinned ||
            prev.snippet !== snippet ||
            prev.updated_at !== fm.updatedAt ||
            prev.trashed_at !== trashedAt
          ) {
            updateNoteStmt.run({
              id,
              title: fm.title,
              folder: disk.folder,
              tags: tagsJson,
              pinned: fm.pinned ? 1 : 0,
              snippet,
              updatedAt: fm.updatedAt,
              trashedAt,
            });
            deleteFtsStmt.run(id);
            if (trashedAt === null) {
              insertFtsStmt.run({ id, title: fm.title, body, tags: fm.tags.join(" ") });
            }
            changed = true;
          }
        }
      });
      tx();

      return { changed };
    },

    close(): void {
      db.close();
    },
  };

  return vault;
}
