import type { NoteboxErrorCode } from "../shared/schemas.js";

export class NoteboxError extends Error {
  readonly code: NoteboxErrorCode;

  constructor(code: NoteboxErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "NoteboxError";
    this.code = code;
  }
}
