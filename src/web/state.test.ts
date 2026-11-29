import { describe, expect, it } from "vitest";
import type { Note, NoteSummary } from "../shared/schemas.js";
import { appReducer, initialAppState } from "./state.js";

const sampleSummary: NoteSummary = {
  id: "note-1",
  title: "First Note",
  folder: null,
  tags: ["work"],
  pinned: false,
  snippet: "Hello world",
  attachmentCount: 0,
  createdAt: "2026-11-27T10:00:00.000Z",
  updatedAt: "2026-11-27T10:00:00.000Z",
  trashedAt: null,
};

const sampleNote: Note = {
  ...sampleSummary,
  body: "Hello world",
};

describe("appReducer", () => {
  it("loads notes and selects a note for editing", () => {
    let state = appReducer(initialAppState, { type: "NOTES_LOADED", notes: [sampleSummary] });
    expect(state.listStatus).toBe("ready");
    expect(state.notes).toEqual([sampleSummary]);

    state = appReducer(state, { type: "NOTE_SELECT_STARTED", noteId: "note-1" });
    expect(state.selectedNoteId).toBe("note-1");
    expect(state.editor).toEqual({ kind: "loading", noteId: "note-1" });

    state = appReducer(state, { type: "NOTE_LOADED", note: sampleNote, attachments: [] });
    expect(state.editor.kind).toBe("editing");
    if (state.editor.kind === "editing") {
      expect(state.editor.note).toEqual(sampleNote);
      expect(state.editor.dirty).toBe(false);
    }
  });

  it("ignores stale NOTE_LOADED events when another note is selected", () => {
    let state = appReducer(initialAppState, { type: "NOTE_SELECT_STARTED", noteId: "note-2" });
    state = appReducer(state, { type: "NOTE_LOADED", note: sampleNote, attachments: [] });

    expect(state.selectedNoteId).toBe("note-2");
    expect(state.editor).toEqual({ kind: "loading", noteId: "note-2" });
  });

  it("refreshes clean editor silently on external update and guards dirty editor with conflict banner", () => {
    let state = appReducer(initialAppState, { type: "NOTE_SELECT_STARTED", noteId: "note-1" });
    state = appReducer(state, { type: "NOTE_LOADED", note: sampleNote, attachments: [] });

    const externalV1: Note = { ...sampleNote, body: "Agent updated cleanly" };
    state = appReducer(state, { type: "EXTERNAL_NOTE_UPDATED", note: externalV1 });
    expect(state.editor.kind === "editing" && state.editor.draftBody).toBe("Agent updated cleanly");
    expect(state.editor.kind === "editing" && state.editor.externalConflict).toBeNull();

    state = appReducer(state, { type: "DRAFT_CHANGED", body: "User is typing..." });
    expect(state.editor.kind === "editing" && state.editor.dirty).toBe(true);

    const externalV2: Note = { ...sampleNote, body: "Agent conflict" };
    state = appReducer(state, { type: "EXTERNAL_NOTE_UPDATED", note: externalV2 });
    expect(state.editor.kind === "editing" && state.editor.externalConflict).toEqual(externalV2);
    expect(state.editor.kind === "editing" && state.editor.draftBody).toBe("User is typing...");

    state = appReducer(state, { type: "EXTERNAL_CONFLICT_RELOAD" });
    expect(state.editor.kind === "editing" && state.editor.draftBody).toBe("Agent conflict");
    expect(state.editor.kind === "editing" && state.editor.dirty).toBe(false);
  });

  it("handles NOTE_CREATED, SIDEBAR_TOGGLED, and QUICK_SWITCHER_SET", () => {
    let state = appReducer(initialAppState, { type: "NOTE_CREATED", note: sampleNote });
    expect(state.notes).toEqual([sampleSummary]);
    expect(state.selectedNoteId).toBe("note-1");

    state = appReducer(state, { type: "SIDEBAR_TOGGLED" });
    expect(state.sidebarOpen).toBe(false);

    state = appReducer(state, { type: "QUICK_SWITCHER_SET", open: true });
    expect(state.quickSwitcherOpen).toBe(true);
  });

  it("auto-generates title from first body line and updates list optimistically", () => {
    const untitled: Note = {
      ...sampleNote,
      title: "Untitled Note",
      body: "",
      snippet: "",
    };
    let state = appReducer(initialAppState, { type: "NOTE_CREATED", note: untitled });
    state = appReducer(state, {
      type: "DRAFT_CHANGED",
      body: "# Weekly Sync\nDiscussed roadmap",
    });

    expect(state.editor.kind === "editing" && state.editor.draftTitle).toBe("Weekly Sync");
    expect(state.notes[0]?.title).toBe("Weekly Sync");
    expect(state.notes[0]?.snippet).toContain("Weekly Sync");

    // Manual title edit locks custom title
    state = appReducer(state, { type: "DRAFT_CHANGED", title: "Custom Title" });
    state = appReducer(state, { type: "DRAFT_CHANGED", body: "# Different Heading" });
    expect(state.editor.kind === "editing" && state.editor.draftTitle).toBe("Custom Title");

    // Clearing title re-enables auto-title
    state = appReducer(state, { type: "DRAFT_CHANGED", title: "" });
    state = appReducer(state, { type: "DRAFT_CHANGED", body: "- [ ] Buy milk" });
    expect(state.editor.kind === "editing" && state.editor.draftTitle).toBe("Buy milk");
  });
});
