export type CursorTriggerMatch =
  | { kind: "tag"; query: string; matchLength: number }
  | { kind: "noteLink"; query: string; matchLength: number };

export function detectCursorTrigger(textBeforeCursor: string): CursorTriggerMatch | null {
  const noteLinkMatch = /(?:^|\s)(>>([^\n]*))$/.exec(textBeforeCursor);
  if (noteLinkMatch && noteLinkMatch[1] !== undefined && noteLinkMatch[2] !== undefined) {
    return {
      kind: "noteLink",
      query: noteLinkMatch[2],
      matchLength: noteLinkMatch[1].length,
    };
  }

  const tagMatch = /(?:^|\s)(#([a-zA-Z0-9_-]*))$/.exec(textBeforeCursor);
  if (tagMatch && tagMatch[1] !== undefined && tagMatch[2] !== undefined) {
    return {
      kind: "tag",
      query: tagMatch[2],
      matchLength: tagMatch[1].length,
    };
  }

  return null;
}

export const NOTE_LINK_PREFIX = "notebox://note/";

export function parseNoteLinkHref(href: string): string | null {
  if (!href.startsWith(NOTE_LINK_PREFIX)) {
    return null;
  }
  const id = href.slice(NOTE_LINK_PREFIX.length).trim();
  return id === "" ? null : id;
}
