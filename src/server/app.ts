import fs from "node:fs";
import path from "node:path";
import { type Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import { NoteboxError } from "../core/errors.js";
import type { Vault } from "../core/vault.js";
import {
  CreateFolderInputSchema,
  CreateNoteInputSchema,
  MoveFolderInputSchema,
  type NoteboxErrorCode,
  RenameFolderInputSchema,
  UpdateNoteInputSchema,
  type VaultEvent,
} from "../shared/schemas.js";
import type { Watcher } from "../watcher/watcher.js";

export type CreateAppOptions = {
  webDistDir?: string;
  watcher?: Watcher;
};

const MoveNoteBodySchema = z.object({
  folder: z.string().nullable(),
});

const TagBodySchema = z.object({
  tag: z.string().min(1),
});

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

function mapErrorToStatus(code: NoteboxErrorCode): ContentfulStatusCode {
  switch (code) {
    case "NOTE_NOT_FOUND":
    case "FOLDER_NOT_FOUND":
    case "ATTACHMENT_NOT_FOUND":
      return 404;
    case "CONFLICT":
      return 409;
    case "VALIDATION_ERROR":
      return 400;
    case "INTERNAL_ERROR":
      return 500;
  }
}

function getDefaultWebDistDir(): string {
  // Bundled CLI runs from dist/cli.js -> dist/web; source runs from src/server -> ../web
  const bundledDir = path.resolve(import.meta.dirname, "web");
  if (fs.existsSync(path.join(bundledDir, "index.html"))) {
    return bundledDir;
  }
  return path.resolve(import.meta.dirname, "../web");
}

async function parseJsonBody(c: { req: { json: () => Promise<unknown> } }): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new NoteboxError("VALIDATION_ERROR", "Request body must be valid JSON");
  }
}

export function createApp(vault: Vault, options?: CreateAppOptions): Hono {
  const app = new Hono();
  const webDistDir = options?.webDistDir ?? getDefaultWebDistDir();
  const watcher = options?.watcher;

  const notify = (event: VaultEvent) => {
    watcher?.emit(event);
  };

  const clientIdOf = (c: Context): string | undefined => {
    const val = c.req.header("x-notebox-client");
    return val && val.trim() !== "" ? val : undefined;
  };

  app.onError((err, c) => {
    if (err instanceof NoteboxError) {
      return c.json(
        { error: { code: err.code, message: err.message } },
        mapErrorToStatus(err.code),
      );
    }
    const message = err instanceof Error ? err.message : "Internal server error";
    return c.json({ error: { code: "INTERNAL_ERROR", message } }, 500);
  });

  app.get("/api/health", (c) => {
    return c.json({ ok: true });
  });

  const handleSse = (c: Context) => {
    return streamSSE(c, async (stream) => {
      await stream.writeSSE({ event: "connected", data: JSON.stringify({ ok: true }) });
      if (!watcher) {
        return;
      }
      await new Promise<void>((resolve) => {
        const unsubscribe = watcher.onChange((evt) => {
          void stream.writeSSE({
            event: evt.type,
            data: JSON.stringify(evt),
          });
        });
        const heartbeat = setInterval(() => {
          void stream.writeSSE({ event: "ping", data: "keepalive" });
        }, 25000);
        stream.onAbort(() => {
          clearInterval(heartbeat);
          unsubscribe();
          resolve();
        });
      });
    });
  };

  app.get("/api/events", handleSse);
  app.get("/events", handleSse);

  // Notes
  app.get("/api/notes/search", (c) => {
    const q = c.req.query("q") ?? "";
    const notes = vault.searchNotes(q);
    return c.json({ notes });
  });

  app.get("/api/notes", (c) => {
    const folderParam = c.req.query("folder");
    const tagParam = c.req.query("tag");
    const trashedParam = c.req.query("includeTrashed");
    const onlyTrashedParam = c.req.query("onlyTrashed");
    const queryParam = c.req.query("q");

    const notes = vault.listNotes({
      folder: folderParam === "" ? null : folderParam,
      tag: tagParam,
      includeTrashed: trashedParam === "true",
      onlyTrashed: onlyTrashedParam === "true",
      query: queryParam,
    });
    return c.json({ notes });
  });

  app.post("/api/notes", async (c) => {
    const rawBody = await parseJsonBody(c);
    const parsed = CreateNoteInputSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new NoteboxError("VALIDATION_ERROR", parsed.error.message);
    }
    const note = vault.createNote(parsed.data);
    notify({ type: "note:created", noteId: note.id, clientId: clientIdOf(c) });
    return c.json({ note }, 201);
  });

  app.get("/api/notes/:id", (c) => {
    const note = vault.getNote(c.req.param("id"));
    return c.json({ note });
  });

  app.patch("/api/notes/:id", async (c) => {
    const rawBody = await parseJsonBody(c);
    const parsed = UpdateNoteInputSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new NoteboxError("VALIDATION_ERROR", parsed.error.message);
    }
    const note = vault.updateNote(c.req.param("id"), parsed.data);
    notify({ type: "note:updated", noteId: note.id, clientId: clientIdOf(c) });
    return c.json({ note });
  });

  app.delete("/api/notes/:id", (c) => {
    const note = vault.deleteNote(c.req.param("id"));
    notify({ type: "note:deleted", noteId: note.id, clientId: clientIdOf(c) });
    return c.json({ note });
  });

  app.post("/api/notes/:id/restore", (c) => {
    const note = vault.restoreNote(c.req.param("id"));
    notify({ type: "note:restored", noteId: note.id, clientId: clientIdOf(c) });
    return c.json({ note });
  });

  app.delete("/api/notes/:id/purge", (c) => {
    const id = c.req.param("id");
    vault.purgeNote(id);
    notify({ type: "note:purged", noteId: id, clientId: clientIdOf(c) });
    return c.json({ ok: true });
  });

  app.post("/api/notes/:id/pin", (c) => {
    const note = vault.pinNote(c.req.param("id"));
    notify({ type: "note:updated", noteId: note.id, clientId: clientIdOf(c) });
    return c.json({ note });
  });

  app.post("/api/notes/:id/unpin", (c) => {
    const note = vault.unpinNote(c.req.param("id"));
    notify({ type: "note:updated", noteId: note.id, clientId: clientIdOf(c) });
    return c.json({ note });
  });

  app.post("/api/notes/:id/move", async (c) => {
    const rawBody = await parseJsonBody(c);
    const parsed = MoveNoteBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new NoteboxError("VALIDATION_ERROR", parsed.error.message);
    }
    const note = vault.moveNote(c.req.param("id"), parsed.data.folder);
    notify({ type: "note:updated", noteId: note.id, clientId: clientIdOf(c) });
    return c.json({ note });
  });

  // Tags
  app.get("/api/tags", (c) => {
    return c.json({ tags: vault.listTags() });
  });

  app.post("/api/notes/:id/tags", async (c) => {
    const rawBody = await parseJsonBody(c);
    const parsed = TagBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new NoteboxError("VALIDATION_ERROR", parsed.error.message);
    }
    const note = vault.addTag(c.req.param("id"), parsed.data.tag);
    notify({ type: "note:updated", noteId: note.id });
    return c.json({ note });
  });

  app.delete("/api/notes/:id/tags/:tag", (c) => {
    const note = vault.removeTag(c.req.param("id"), c.req.param("tag"));
    notify({ type: "note:updated", noteId: note.id });
    return c.json({ note });
  });

  // Folders
  app.get("/api/folders", (c) => {
    return c.json({ folders: vault.listFolders() });
  });

  app.post("/api/folders", async (c) => {
    const rawBody = await parseJsonBody(c);
    const parsed = CreateFolderInputSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new NoteboxError("VALIDATION_ERROR", parsed.error.message);
    }
    const folder = vault.createFolder(parsed.data.path);
    notify({ type: "folder:changed" });
    return c.json({ folder }, 201);
  });

  app.patch("/api/folders/rename", async (c) => {
    const rawBody = await parseJsonBody(c);
    const parsed = RenameFolderInputSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new NoteboxError("VALIDATION_ERROR", parsed.error.message);
    }
    const folder = vault.renameFolder(parsed.data.from, parsed.data.toName);
    notify({ type: "folder:changed" });
    return c.json({ folder });
  });

  app.post("/api/folders/move", async (c) => {
    const rawBody = await parseJsonBody(c);
    const parsed = MoveFolderInputSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new NoteboxError("VALIDATION_ERROR", parsed.error.message);
    }
    const folder = vault.moveFolder(parsed.data.from, parsed.data.toParent);
    notify({ type: "folder:changed" });
    return c.json({ folder });
  });

  app.delete("/api/folders", (c) => {
    const folderPath = c.req.query("path") ?? "";
    const result = vault.deleteFolder(folderPath);
    notify({ type: "folder:changed" });
    return c.json(result);
  });

  // Attachments
  app.get("/api/attachments", (c) => {
    return c.json({ attachments: vault.listAllAttachments() });
  });

  app.get("/api/notes/:id/attachments", (c) => {
    const attachments = vault.listAttachments(c.req.param("id"));
    return c.json({ attachments });
  });

  app.post("/api/notes/:id/attachments", async (c) => {
    const noteId = c.req.param("id");
    const contentType = c.req.header("content-type") ?? "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await c.req.formData();
      const file = formData.get("file");
      if (!(file instanceof File)) {
        throw new NoteboxError("VALIDATION_ERROR", "Missing 'file' field in form data");
      }
      const buffer = new Uint8Array(await file.arrayBuffer());
      const attachment = vault.addAttachment(noteId, file.name, buffer, file.type);
      notify({ type: "note:updated", noteId });
      return c.json({ attachment }, 201);
    }
    const filename = c.req.header("x-filename") ?? "attachment.bin";
    const buffer = new Uint8Array(await c.req.arrayBuffer());
    if (buffer.byteLength === 0) {
      throw new NoteboxError("VALIDATION_ERROR", "Attachment body cannot be empty");
    }
    const attachment = vault.addAttachment(noteId, filename, buffer, contentType || undefined);
    notify({ type: "note:updated", noteId });
    return c.json({ attachment }, 201);
  });

  app.delete("/api/notes/:id/attachments/:attachmentId", (c) => {
    const noteId = c.req.param("id");
    vault.removeAttachment(noteId, c.req.param("attachmentId"));
    notify({ type: "note:updated", noteId });
    return c.json({ ok: true });
  });

  app.get("/api/attachments/:attachmentId/:filename?", (c) => {
    const { attachment, filePath } = vault.getAttachmentFile(c.req.param("attachmentId"));
    const data = fs.readFileSync(filePath);
    return c.body(data, 200, {
      "Content-Type": attachment.mimeType,
      "Cache-Control": "private, max-age=31536000",
    });
  });

  // Trash
  app.get("/api/trash", (c) => {
    return c.json({ notes: vault.listTrash() });
  });

  app.post("/api/trash/empty", (c) => {
    const result = vault.emptyTrash();
    notify({ type: "trash:emptied", purgedCount: result.purgedCount });
    return c.json(result);
  });

  // Static Web UI fallback
  app.get("*", (c) => {
    const reqPath = c.req.path === "/" ? "/index.html" : c.req.path;
    const resolvedRoot = path.resolve(webDistDir);
    const candidate = path.resolve(resolvedRoot, `.${reqPath}`);

    if (
      candidate.startsWith(resolvedRoot + path.sep) &&
      fs.existsSync(candidate) &&
      fs.statSync(candidate).isFile()
    ) {
      const ext = path.extname(candidate);
      const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
      const content = fs.readFileSync(candidate);
      return c.body(content, 200, { "Content-Type": contentType });
    }

    const indexPath = path.join(resolvedRoot, "index.html");
    if (fs.existsSync(indexPath)) {
      const html = fs.readFileSync(indexPath, "utf8");
      return c.html(html);
    }

    return c.json({ error: { code: "NOTE_NOT_FOUND", message: "Not found" } }, 404);
  });

  return app;
}
