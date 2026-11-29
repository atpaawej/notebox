import { describe, expect, it } from "vitest";
import type { NoteSummary } from "../shared/schemas.js";
import { groupNotesByDate } from "./dateGroups.js";

function makeNote(id: string, updatedAt: string, pinned = false): NoteSummary {
  return {
    id,
    title: id,
    folder: null,
    tags: [],
    pinned,
    snippet: "",
    attachmentCount: 0,
    createdAt: updatedAt,
    updatedAt,
    trashedAt: null,
  };
}

describe("groupNotesByDate", () => {
  it("groups pinned separately and buckets remaining notes into Apple Notes date sections", () => {
    const now = new Date(2026, 10, 27, 12, 0, 0);
    const notes = [
      makeNote("p1", new Date(2026, 9, 1, 10, 0).toISOString(), true),
      makeNote("t1", new Date(2026, 10, 27, 8, 30).toISOString()),
      makeNote("w1", new Date(2026, 10, 23, 15, 0).toISOString()),
      makeNote("m1", new Date(2026, 10, 5, 10, 0).toISOString()),
      makeNote("e1", new Date(2026, 8, 10, 10, 0).toISOString()),
    ];

    const result = groupNotesByDate(notes, { now });

    expect(result.pinned.map((n) => n.id)).toEqual(["p1"]);
    expect(result.groups.map((g) => ({ label: g.label, ids: g.notes.map((n) => n.id) }))).toEqual([
      { label: "Today", ids: ["t1"] },
      { label: "Previous 7 Days", ids: ["w1"] },
      { label: "Previous 30 Days", ids: ["m1"] },
      { label: "Earlier", ids: ["e1"] },
    ]);
  });
});
