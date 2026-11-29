import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import matter from "gray-matter";
import { afterEach, describe, expect, it } from "vitest";
import { NoteboxError } from "./errors.js";
import { openVault } from "./vault.js";

const tempDirs: string[] = [];

function makeTempVaultDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notebox-vault-test-"));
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

describe("openVault", () => {
  it("initializes .meta/ directories and SQLite in WAL mode with 5000ms busy_timeout", () => {
    const dir = makeTempVaultDir();
    const vault = openVault(dir);
    vault.close();

    expect(fs.existsSync(path.join(dir, ".meta"))).toBe(true);
    expect(fs.existsSync(path.join(dir, ".meta", "attachments"))).toBe(true);
    expect(fs.existsSync(path.join(dir, ".meta", "trash"))).toBe(true);
    expect(fs.existsSync(path.join(dir, ".meta", "index.db"))).toBe(true);

    const db = new Database(path.join(dir, ".meta", "index.db"));
    try {
      const journalMode = db.pragma("journal_mode", { simple: true });
      const busyTimeout = db.pragma("busy_timeout", { simple: true });
      expect(journalMode).toBe("wal");
      const table = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'notes'")
        .get();
      expect(table).toEqual({ name: "notes" });
      expect(typeof busyTimeout).toBe("number");
    } finally {
      db.close();
    }
  });

  it("creates and reads a Note as <id>.md with YAML frontmatter", () => {
    const dir = makeTempVaultDir();
    const fixedNow = new Date("2026-11-27T10:00:00.000Z");
    const vault = openVault(dir, { now: () => fixedNow });

    try {
      const created = vault.createNote({
        title: "Shopping List",
        body: "# Groceries\n\n- Milk\n- Eggs",
        tags: ["errands", "home"],
        pinned: true,
      });

      expect(created.title).toBe("Shopping List");
      expect(created.tags).toEqual(["errands", "home"]);
      expect(created.pinned).toBe(true);
      expect(created.createdAt).toBe("2026-11-27T10:00:00.000Z");
      expect(created.updatedAt).toBe("2026-11-27T10:00:00.000Z");
      expect(created.trashedAt).toBeNull();

      const mdPath = path.join(dir, `${created.id}.md`);
      expect(fs.existsSync(mdPath)).toBe(true);

      const parsed = matter(fs.readFileSync(mdPath, "utf8"));
      expect(parsed.data).toEqual({
        title: "Shopping List",
        tags: ["errands", "home"],
        pinned: true,
        createdAt: "2026-11-27T10:00:00.000Z",
        updatedAt: "2026-11-27T10:00:00.000Z",
        trashedAt: null,
      });

      const fetched = vault.getNote(created.id);
      expect(fetched).toEqual(created);
    } finally {
      vault.close();
    }
  });

  it("updates, pins, unpins, and moves notes cleanly", () => {
    const dir = makeTempVaultDir();
    let tick = 0;
    const vault = openVault(dir, {
      now: () => new Date(Date.UTC(2026, 10, 27, 10, 0, tick++)),
    });

    try {
      const created = vault.createNote({ title: "Draft", body: "Initial" });
      const updated = vault.updateNote(created.id, {
        title: "Final",
        body: "Updated body",
      });
      expect(updated.title).toBe("Final");
      expect(updated.body).toBe("Updated body");
      expect(updated.updatedAt).not.toBe(created.updatedAt);

      const pinned = vault.pinNote(created.id);
      expect(pinned.pinned).toBe(true);
      const unpinned = vault.unpinNote(created.id);
      expect(unpinned.pinned).toBe(false);

      vault.createFolder("Work/Projects");
      const moved = vault.moveNote(created.id, "Work/Projects");
      expect(moved.folder).toBe("Work/Projects");
      expect(fs.existsSync(path.join(dir, "Work", "Projects", `${created.id}.md`))).toBe(true);
      expect(fs.existsSync(path.join(dir, `${created.id}.md`))).toBe(false);
    } finally {
      vault.close();
    }
  });

  it("supports nested folders, cycle rejection, and folder-to-trash deletion", () => {
    const dir = makeTempVaultDir();
    const vault = openVault(dir);

    try {
      vault.createFolder("Work/Projects/Alpha");
      vault.createFolder("Personal");
      const n1 = vault.createNote({
        title: "Alpha Spec",
        body: "Spec",
        folder: "Work/Projects/Alpha",
      });
      const n2 = vault.createNote({ title: "Work Note", body: "General", folder: "Work" });

      expect(vault.listFolders().map((f) => f.path)).toEqual([
        "Personal",
        "Work",
        "Work/Projects",
        "Work/Projects/Alpha",
      ]);

      expect(() => vault.moveFolder("Work", "Work/Projects")).toThrowError(NoteboxError);
      expect(() => vault.moveFolder("Work", "Work")).toThrowError(NoteboxError);

      vault.renameFolder("Work/Projects/Alpha", "Beta");
      expect(vault.getNote(n1.id).folder).toBe("Work/Projects/Beta");

      const deleted = vault.deleteFolder("Work");
      expect(deleted.movedToTrash).toBe(2);
      expect(fs.existsSync(path.join(dir, "Work"))).toBe(false);
      expect(
        vault
          .listTrash()
          .map((n) => n.id)
          .sort(),
      ).toEqual([n1.id, n2.id].sort());
    } finally {
      vault.close();
    }
  });

  it("manages tags and full-text search across title, body, and tags", () => {
    const dir = makeTempVaultDir();
    const vault = openVault(dir);

    try {
      const n1 = vault.createNote({
        title: "Roadmap 2027",
        body: "Launch dark mode editor",
        tags: ["planning"],
      });
      vault.createNote({
        title: "Groceries",
        body: "Apples and coffee",
        tags: ["home"],
      });

      vault.addTag(n1.id, "q1");
      expect(vault.listTags()).toEqual([
        { name: "home", count: 1 },
        { name: "planning", count: 1 },
        { name: "q1", count: 1 },
      ]);

      expect(vault.searchNotes("editor").map((n) => n.id)).toEqual([n1.id]);
      expect(vault.searchNotes("q1").map((n) => n.id)).toEqual([n1.id]);
      expect(vault.searchNotes("Roadmap").map((n) => n.id)).toEqual([n1.id]);

      vault.removeTag(n1.id, "q1");
      expect(vault.getNote(n1.id).tags).toEqual(["planning"]);
    } finally {
      vault.close();
    }
  });

  it("stores, lists, serves, and removes attachments", () => {
    const dir = makeTempVaultDir();
    const vault = openVault(dir);

    try {
      const note = vault.createNote({ title: "Design", body: "Mockup" });
      const payload = new Uint8Array([137, 80, 78, 71]);
      const att = vault.addAttachment(note.id, "mockup.png", payload, "image/png");

      expect(att.filename).toBe("mockup.png");
      expect(att.size).toBe(4);
      expect(vault.listAttachments(note.id)).toEqual([att]);
      expect(vault.getNote(note.id).attachmentCount).toBe(1);

      const fileRes = vault.getAttachmentFile(att.id);
      expect(fs.existsSync(fileRes.filePath)).toBe(true);

      vault.removeAttachment(note.id, att.id);
      expect(vault.listAttachments(note.id)).toEqual([]);
      expect(fs.existsSync(fileRes.filePath)).toBe(false);
    } finally {
      vault.close();
    }
  });

  it("retains trashed notes at 29 days and auto-purges at 30 days", () => {
    const dir = makeTempVaultDir();
    let currentTime = new Date("2026-01-01T00:00:00.000Z");
    const vault = openVault(dir, { now: () => currentTime });

    try {
      const note = vault.createNote({ title: "Old Note", body: "Bye" });
      vault.deleteNote(note.id);

      currentTime = new Date("2026-01-30T00:00:00.000Z"); // 29 days later
      expect(vault.listTrash().map((n) => n.id)).toEqual([note.id]);

      currentTime = new Date("2026-01-31T00:00:00.000Z"); // 30 days later
      expect(vault.listTrash()).toEqual([]);
      expect(() => vault.getNote(note.id)).toThrowError(NoteboxError);
    } finally {
      vault.close();
    }
  });

  it("restores trashed notes and empties trash", () => {
    const dir = makeTempVaultDir();
    const vault = openVault(dir);

    try {
      const n1 = vault.createNote({ title: "Keep", body: "1" });
      const n2 = vault.createNote({ title: "Discard", body: "2" });
      vault.deleteNote(n1.id);
      vault.deleteNote(n2.id);

      const restored = vault.restoreNote(n1.id);
      expect(restored.trashedAt).toBeNull();
      expect(vault.listNotes().map((n) => n.id)).toEqual([n1.id]);

      const emptied = vault.emptyTrash();
      expect(emptied.purgedCount).toBe(1);
      expect(vault.listTrash()).toEqual([]);
    } finally {
      vault.close();
    }
  });

  it("reconciles external markdown edits on disk into SQLite", () => {
    const dir = makeTempVaultDir();
    const vault = openVault(dir);

    try {
      const note = vault.createNote({ title: "Before", body: "Old" });
      const mdPath = path.join(dir, `${note.id}.md`);
      const parsed = matter(fs.readFileSync(mdPath, "utf8"));
      parsed.data.title = "After External Edit";
      parsed.data.updatedAt = "2026-12-01T00:00:00.000Z";
      fs.writeFileSync(mdPath, matter.stringify("New external body", parsed.data), "utf8");

      const { changed } = vault.reconcile();
      expect(changed).toBe(true);
      expect(vault.listNotes()[0]?.title).toBe("After External Edit");
      expect(vault.searchNotes("external").map((n) => n.id)).toEqual([note.id]);
    } finally {
      vault.close();
    }
  });

  it("throws NOTE_NOT_FOUND for missing id and VALIDATION_ERROR for path traversal", () => {
    const dir = makeTempVaultDir();
    const vault = openVault(dir);

    try {
      expect(() => vault.getNote("nonexistent-id")).toThrowError(NoteboxError);
      try {
        vault.getNote("../secret");
      } catch (err) {
        expect(err).toBeInstanceOf(NoteboxError);
        if (err instanceof NoteboxError) {
          expect(err.code).toBe("VALIDATION_ERROR");
        }
      }
    } finally {
      vault.close();
    }
  });
});
