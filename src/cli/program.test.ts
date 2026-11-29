import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "./program.js";

const tempDirs: string[] = [];

function makeTempVaultDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notebox-cli-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  delete process.env.NOTEBOX_DIR;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("notebox CLI", () => {
  it("creates, gets, updates, pins, searches, and lists notes with --json and --dir", async () => {
    const dir = makeTempVaultDir();
    const out: string[] = [];
    const err: string[] = [];

    const createCode = await runCli(
      ["--dir", dir, "--json", "note", "create", "--title", "CLI Note", "--body", "Hello CLI"],
      {
        stdout: (s) => out.push(s),
        stderr: (s) => err.push(s),
        now: () => new Date("2026-11-27T14:00:00.000Z"),
      },
    );

    expect(createCode).toBe(0);
    expect(err).toEqual([]);
    const created = JSON.parse(out[0] ?? "{}") as {
      note: { id: string; title: string; body: string };
    };
    expect(created.note.title).toBe("CLI Note");

    out.length = 0;
    const updateCode = await runCli(
      [
        "--dir",
        dir,
        "--json",
        "note",
        "update",
        created.note.id,
        "--title",
        "Updated CLI",
        "--pin",
      ],
      { stdout: (s) => out.push(s), stderr: (s) => err.push(s) },
    );
    expect(updateCode).toBe(0);
    const updated = JSON.parse(out[0] ?? "{}") as { note: { title: string; pinned: boolean } };
    expect(updated.note.title).toBe("Updated CLI");
    expect(updated.note.pinned).toBe(true);

    out.length = 0;
    const searchCode = await runCli(["--dir", dir, "--json", "note", "search", "Hello"], {
      stdout: (s) => out.push(s),
      stderr: (s) => err.push(s),
    });
    expect(searchCode).toBe(0);
    const searched = JSON.parse(out[0] ?? "{}") as { notes: Array<{ id: string }> };
    expect(searched.notes.map((n) => n.id)).toEqual([created.note.id]);
  });

  it("manages folders, tags, attachments, and trash via CLI", async () => {
    const dir = makeTempVaultDir();
    const out: string[] = [];
    const err: string[] = [];

    await runCli(["--dir", dir, "--json", "folder", "create", "Work/Specs"], {
      stdout: (s) => out.push(s),
      stderr: (s) => err.push(s),
    });

    out.length = 0;
    await runCli(
      ["--dir", dir, "--json", "note", "create", "--title", "Spec", "--folder", "Work/Specs"],
      { stdout: (s) => out.push(s), stderr: (s) => err.push(s) },
    );
    const { note } = JSON.parse(out[0] ?? "{}") as { note: { id: string } };

    out.length = 0;
    await runCli(["--dir", dir, "--json", "tag", "add", note.id, "architecture"], {
      stdout: (s) => out.push(s),
      stderr: (s) => err.push(s),
    });
    expect((JSON.parse(out[0] ?? "{}") as { note: { tags: string[] } }).note.tags).toEqual([
      "architecture",
    ]);

    const sampleFile = path.join(dir, "sample.txt");
    fs.writeFileSync(sampleFile, "hello attachment", "utf8");
    out.length = 0;
    const attCode = await runCli(
      ["--dir", dir, "--json", "attachment", "add", note.id, sampleFile],
      {
        stdout: (s) => out.push(s),
        stderr: (s) => err.push(s),
      },
    );
    expect(attCode).toBe(0);
    const { attachment } = JSON.parse(out[0] ?? "{}") as { attachment: { filename: string } };
    expect(attachment.filename).toBe("sample.txt");

    out.length = 0;
    await runCli(["--dir", dir, "--json", "folder", "delete", "Work"], {
      stdout: (s) => out.push(s),
      stderr: (s) => err.push(s),
    });
    expect((JSON.parse(out[0] ?? "{}") as { movedToTrash: number }).movedToTrash).toBe(1);

    out.length = 0;
    await runCli(["--dir", dir, "--json", "trash", "empty"], {
      stdout: (s) => out.push(s),
      stderr: (s) => err.push(s),
    });
    expect((JSON.parse(out[0] ?? "{}") as { purgedCount: number }).purgedCount).toBe(1);
  });

  it("supports stdin '-' body and NOTEBOX_DIR environment variable", async () => {
    const dir = makeTempVaultDir();
    process.env.NOTEBOX_DIR = dir;
    const out: string[] = [];

    const code = await runCli(
      ["--json", "note", "create", "--title", "Piped Note", "--body", "-"],
      {
        stdinText: async () => "Line 1\nLine 2 from stdin",
        stdout: (s) => out.push(s),
        stderr: () => {},
      },
    );

    expect(code).toBe(0);
    const created = JSON.parse(out[0] ?? "{}") as { note: { title: string; body: string } };
    expect(created.note.title).toBe("Piped Note");
    expect(created.note.body).toBe("Line 1\nLine 2 from stdin");
  });

  it("returns non-zero exit code and JSON error on missing note", async () => {
    const dir = makeTempVaultDir();
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(["--dir", dir, "--json", "note", "get", "missing-id"], {
      stdout: (s) => out.push(s),
      stderr: (s) => err.push(s),
    });

    expect(code).toBe(2);
    expect(out).toEqual([]);
    const errorPayload = JSON.parse(err[0] ?? "{}") as { error: { code: string } };
    expect(errorPayload.error.code).toBe("NOTE_NOT_FOUND");
  });
});
