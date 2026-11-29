import { z } from "zod";

export const NoteFrontmatterSchema = z.object({
  title: z.string(),
  tags: z.array(z.string()).default([]),
  pinned: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
  trashedAt: z.string().nullable().default(null),
});

export type NoteFrontmatter = z.infer<typeof NoteFrontmatterSchema>;

export const NoteSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  folder: z.string().nullable(),
  tags: z.array(z.string()),
  pinned: z.boolean(),
  snippet: z.string(),
  attachmentCount: z.number().int().nonnegative().default(0),
  createdAt: z.string(),
  updatedAt: z.string(),
  trashedAt: z.string().nullable(),
});

export type NoteSummary = z.infer<typeof NoteSummarySchema>;

export const NoteSchema = NoteSummarySchema.extend({
  body: z.string(),
});

export type Note = z.infer<typeof NoteSchema>;

export const CreateNoteInputSchema = z.object({
  title: z.string().optional(),
  body: z.string().default(""),
  folder: z.string().nullable().optional(),
  tags: z.array(z.string()).optional(),
  pinned: z.boolean().optional(),
});

export type CreateNoteInput = z.input<typeof CreateNoteInputSchema>;

export const UpdateNoteInputSchema = z.object({
  title: z.string().optional(),
  body: z.string().optional(),
  folder: z.string().nullable().optional(),
  tags: z.array(z.string()).optional(),
  pinned: z.boolean().optional(),
});

export type UpdateNoteInput = z.input<typeof UpdateNoteInputSchema>;

export const ListNotesFilterSchema = z.object({
  folder: z.string().nullable().optional(),
  tag: z.string().optional(),
  includeTrashed: z.boolean().optional(),
  onlyTrashed: z.boolean().optional(),
  query: z.string().optional(),
});

export type ListNotesFilter = z.input<typeof ListNotesFilterSchema>;

export const FolderSummarySchema = z.object({
  path: z.string(),
  name: z.string(),
  parent: z.string().nullable(),
  noteCount: z.number().int().nonnegative(),
});

export type FolderSummary = z.infer<typeof FolderSummarySchema>;

export const CreateFolderInputSchema = z.object({
  path: z.string().min(1),
});

export type CreateFolderInput = z.input<typeof CreateFolderInputSchema>;

export const RenameFolderInputSchema = z.object({
  from: z.string().min(1),
  toName: z.string().min(1),
});

export type RenameFolderInput = z.input<typeof RenameFolderInputSchema>;

export const MoveFolderInputSchema = z.object({
  from: z.string().min(1),
  toParent: z.string().nullable(),
});

export type MoveFolderInput = z.input<typeof MoveFolderInputSchema>;

export const TagSummarySchema = z.object({
  name: z.string(),
  count: z.number().int().nonnegative(),
});

export type TagSummary = z.infer<typeof TagSummarySchema>;

export const AttachmentSchema = z.object({
  id: z.string(),
  noteId: z.string(),
  filename: z.string(),
  mimeType: z.string(),
  size: z.number().int().nonnegative(),
  createdAt: z.string(),
  url: z.string(),
});

export type Attachment = z.infer<typeof AttachmentSchema>;

export const AttachmentWithNoteSchema = AttachmentSchema.extend({
  noteTitle: z.string(),
});

export type AttachmentWithNote = z.infer<typeof AttachmentWithNoteSchema>;

export const VaultEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("note:created"),
    noteId: z.string(),
    clientId: z.string().optional(),
  }),
  z.object({
    type: z.literal("note:updated"),
    noteId: z.string(),
    clientId: z.string().optional(),
  }),
  z.object({
    type: z.literal("note:deleted"),
    noteId: z.string(),
    clientId: z.string().optional(),
  }),
  z.object({
    type: z.literal("note:restored"),
    noteId: z.string(),
    clientId: z.string().optional(),
  }),
  z.object({ type: z.literal("note:purged"), noteId: z.string(), clientId: z.string().optional() }),
  z.object({ type: z.literal("folder:changed"), clientId: z.string().optional() }),
  z.object({
    type: z.literal("trash:emptied"),
    purgedCount: z.number().int().nonnegative(),
    clientId: z.string().optional(),
  }),
  z.object({ type: z.literal("vault:reconciled"), clientId: z.string().optional() }),
]);

export type VaultEvent = z.infer<typeof VaultEventSchema>;

export const NoteboxErrorCodeSchema = z.enum([
  "NOTE_NOT_FOUND",
  "FOLDER_NOT_FOUND",
  "ATTACHMENT_NOT_FOUND",
  "CONFLICT",
  "VALIDATION_ERROR",
  "INTERNAL_ERROR",
]);

export type NoteboxErrorCode = z.infer<typeof NoteboxErrorCodeSchema>;

export const ApiErrorResponseSchema = z.object({
  error: z.object({
    code: NoteboxErrorCodeSchema,
    message: z.string(),
  }),
});

export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;
