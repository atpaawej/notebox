import { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { createNoteEditorExtensions } from "./editorExtensions.js";

describe("TipTap Markdown round-tripping", () => {
  it("preserves headings, formatting, checklists, code blocks, and links", () => {
    const sample = [
      "# Project Plan",
      "",
      "This has **bold** and *italic* text with a [link](https://example.com).",
      "",
      "- [ ] Draft spec",
      "- [x] Ship v1",
      "",
      "[AGENTS.md](/api/attachments/att-1/AGENTS.md)",
      "",
      "```ts",
      "const ok = true;",
      "```",
    ].join("\n");

    const editor = new Editor({
      extensions: createNoteEditorExtensions(),
      content: sample,
      contentType: "markdown",
    });

    try {
      const roundTripped = editor.getMarkdown();
      expect(roundTripped).toContain("# Project Plan");
      expect(roundTripped).toContain("**bold**");
      expect(roundTripped).toContain("*italic*");
      expect(roundTripped).toContain("[link](https://example.com)");
      expect(roundTripped).toContain("- [ ] Draft spec");
      expect(roundTripped).toContain("- [x] Ship v1");
      expect(roundTripped).toContain("[AGENTS.md](/api/attachments/att-1/AGENTS.md)");
      expect(roundTripped).toContain("const ok = true;");
    } finally {
      editor.destroy();
    }
  });
});
