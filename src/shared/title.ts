const DEFAULT_TITLE = "Untitled Note";
const TITLE_MAX_LENGTH = 80;
const SNIPPET_MAX_LENGTH = 160;

export function makeSnippet(body: string): string {
  const plain = body
    .replace(/^#+\s+/gm, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~[\]()>#-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= SNIPPET_MAX_LENGTH) {
    return plain;
  }
  return `${plain.slice(0, SNIPPET_MAX_LENGTH - 1).trimEnd()}…`;
}

export function deriveNoteTitle(body: string, fallback = DEFAULT_TITLE): string {
  const lines = body.split(/\r?\n/);
  for (const rawLine of lines) {
    const cleaned = rawLine
      .replace(/^#{1,6}\s+/, "")
      .replace(/^>\s+/, "")
      .replace(/^[-*+]\s+\[[ xX]\]\s+/, "")
      .replace(/^[-*+]\s+/, "")
      .replace(/^\d+\.\s+/, "")
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/[*_`~]/g, "")
      .replace(/\s+/g, " ")
      .trim();

    if (cleaned !== "") {
      if (cleaned.length <= TITLE_MAX_LENGTH) {
        return cleaned;
      }
      return `${cleaned.slice(0, TITLE_MAX_LENGTH - 1).trimEnd()}…`;
    }
  }
  return fallback;
}
