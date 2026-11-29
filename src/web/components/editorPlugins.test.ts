import { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { createNoteEditorExtensions } from "./editorExtensions.js";
import { findTextMatches } from "./editorPlugins.js";

describe("editorPlugins", () => {
  it("finds case-insensitive text matches in TipTap doc", () => {
    const editor = new Editor({
      extensions: createNoteEditorExtensions(),
      content: "# Hello World\n\nhello again, Hello!",
      contentType: "markdown",
    });

    try {
      const matches = findTextMatches(editor.state.doc, "hello");
      expect(matches).toHaveLength(3);
    } finally {
      editor.destroy();
    }
  });
});
