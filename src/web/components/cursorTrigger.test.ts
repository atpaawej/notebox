import { describe, expect, it } from "vitest";
import { detectCursorTrigger, parseNoteLinkHref } from "./cursorTrigger.js";

describe("detectCursorTrigger", () => {
  it("detects #tag triggers at start or after whitespace", () => {
    expect(detectCursorTrigger("#pro")).toEqual({ kind: "tag", query: "pro", matchLength: 4 });
    expect(detectCursorTrigger("Working on #")).toEqual({
      kind: "tag",
      query: "",
      matchLength: 1,
    });
    expect(detectCursorTrigger("email#notatag")).toBeNull();
  });

  it("detects >> note link triggers at start or after whitespace", () => {
    expect(detectCursorTrigger(">>")).toEqual({ kind: "noteLink", query: "", matchLength: 2 });
    expect(detectCursorTrigger("See >>Meet")).toEqual({
      kind: "noteLink",
      query: "Meet",
      matchLength: 6,
    });
  });

  it("parses notebox://note/<id> links", () => {
    expect(parseNoteLinkHref("notebox://note/abc-123")).toBe("abc-123");
    expect(parseNoteLinkHref("https://example.com")).toBeNull();
  });
});
