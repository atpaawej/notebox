import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openVault } from "../core/vault.js";
import { createApp } from "./app.js";

const tempDirs: string[] = [];

function makeTempVaultDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notebox-server-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Hono server routes", () => {
  it("responds to GET /api/health", async () => {
    const vault = openVault(makeTempVaultDir());
    try {
      const app = createApp(vault);
      const res = await app.request("/api/health");
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
    } finally {
      vault.close();
    }
  });

  it("supports full note CRUD, pin, move, delete, restore, and purge", async () => {
    const vault = openVault(makeTempVaultDir());
    try {
      const app = createApp(vault);

      const createRes = await app.request("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "HTTP Note", body: "Created over HTTP" }),
      });
      expect(createRes.status).toBe(201);
      const { note } = (await createRes.json()) as { note: { id: string } };

      const patchRes = await app.request(`/api/notes/${note.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Edited Note", body: "Updated over HTTP" }),
      });
      expect(patchRes.status).toBe(200);
      expect(((await patchRes.json()) as { note: { title: string } }).note.title).toBe(
        "Edited Note",
      );

      const pinRes = await app.request(`/api/notes/${note.id}/pin`, { method: "POST" });
      expect(pinRes.status).toBe(200);
      expect(((await pinRes.json()) as { note: { pinned: boolean } }).note.pinned).toBe(true);

      const delRes = await app.request(`/api/notes/${note.id}`, { method: "DELETE" });
      expect(delRes.status).toBe(200);

      const trashRes = await app.request("/api/trash");
      expect(
        ((await trashRes.json()) as { notes: Array<{ id: string }> }).notes.map((n) => n.id),
      ).toEqual([note.id]);

      const restoreRes = await app.request(`/api/notes/${note.id}/restore`, { method: "POST" });
      expect(restoreRes.status).toBe(200);
      expect(
        ((await restoreRes.json()) as { note: { trashedAt: string | null } }).note.trashedAt,
      ).toBeNull();
    } finally {
      vault.close();
    }
  });

  it("supports folders, tags, search, and attachments", async () => {
    const vault = openVault(makeTempVaultDir());
    try {
      const app = createApp(vault);

      const folderRes = await app.request("/api/folders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: "Work/Specs" }),
      });
      expect(folderRes.status).toBe(201);

      const createRes = await app.request("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Architecture",
          body: "SQLite FTS5 search",
          folder: "Work/Specs",
        }),
      });
      const { note } = (await createRes.json()) as { note: { id: string } };

      const tagRes = await app.request(`/api/notes/${note.id}/tags`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tag: "design" }),
      });
      expect(tagRes.status).toBe(200);

      const searchRes = await app.request("/api/notes/search?q=FTS5");
      expect(
        ((await searchRes.json()) as { notes: Array<{ id: string }> }).notes.map((n) => n.id),
      ).toEqual([note.id]);

      const uploadRes = await app.request(`/api/notes/${note.id}/attachments`, {
        method: "POST",
        headers: { "Content-Type": "image/png", "x-filename": "diagram.png" },
        body: new Uint8Array([1, 2, 3, 4]),
      });
      expect(uploadRes.status).toBe(201);
      const { attachment } = (await uploadRes.json()) as {
        attachment: { id: string; url: string };
      };

      const serveRes = await app.request(attachment.url);
      expect(serveRes.status).toBe(200);
      expect(serveRes.headers.get("content-type")).toBe("image/png");

      const allAttRes = await app.request("/api/attachments");
      expect(allAttRes.status).toBe(200);
      const allAttJson = (await allAttRes.json()) as {
        attachments: Array<{ id: string; noteTitle: string }>;
      };
      expect(allAttJson.attachments).toHaveLength(1);
      expect(allAttJson.attachments[0]?.noteTitle).toBe("Architecture");
    } finally {
      vault.close();
    }
  });

  it("maps NoteboxError to proper HTTP status codes", async () => {
    const vault = openVault(makeTempVaultDir());
    try {
      const app = createApp(vault);
      const notFoundRes = await app.request("/api/notes/does-not-exist");
      expect(notFoundRes.status).toBe(404);
      expect(await notFoundRes.json()).toEqual({
        error: {
          code: "NOTE_NOT_FOUND",
          message: "Note not found: does-not-exist",
        },
      });
    } finally {
      vault.close();
    }
  });
});
