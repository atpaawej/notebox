import type {
  Attachment,
  AttachmentWithNote,
  FolderSummary,
  Note,
  NoteSummary,
  TagSummary,
} from "../shared/schemas.js";
import { deriveNoteTitle, makeSnippet } from "../shared/title.js";

export type SidebarFilter =
  | { kind: "all" }
  | { kind: "library" }
  | { kind: "folder"; path: string }
  | { kind: "tag"; name: string }
  | { kind: "trash" };

export type LibraryTab = "all" | "images" | "files";

export type FolderDialogState =
  | null
  | { kind: "create"; parent: string | null }
  | { kind: "rename"; folder: FolderSummary }
  | { kind: "move"; folder: FolderSummary }
  | { kind: "delete"; folder: FolderSummary };

export type EditorPaneState =
  | { kind: "empty" }
  | { kind: "loading"; noteId: string }
  | {
      kind: "editing";
      note: Note;
      draftTitle: string;
      draftBody: string;
      titleAuto: boolean;
      dirty: boolean;
      saving: boolean;
      saveError: string | null;
      externalConflict: Note | null;
      attachments: Attachment[];
    };

export type AppState = {
  filter: SidebarFilter;
  searchQuery: string;
  notes: NoteSummary[];
  folders: FolderSummary[];
  tags: TagSummary[];
  trashCount: number;
  libraryAttachments: AttachmentWithNote[];
  libraryTab: LibraryTab;
  listStatus: "loading" | "ready" | "error";
  listError: string | null;
  selectedNoteId: string | null;
  sidebarOpen: boolean;
  mobileSidebarOpen: boolean;
  quickSwitcherOpen: boolean;
  findInNoteOpen: boolean;
  autoSortChecked: boolean;
  emptyTrashDialogOpen: boolean;
  folderDialog: FolderDialogState;
  editor: EditorPaneState;
};

export type AppEvent =
  | {
      type: "WORKSPACE_LOADED";
      notes: NoteSummary[];
      folders: FolderSummary[];
      tags: TagSummary[];
      trashCount: number;
      libraryAttachments: AttachmentWithNote[];
    }
  | { type: "LIBRARY_TAB_CHANGED"; tab: LibraryTab }
  | { type: "NOTES_LOAD_STARTED" }
  | { type: "NOTES_LOADED"; notes: NoteSummary[] }
  | { type: "NOTES_LOAD_FAILED"; error: string }
  | { type: "FILTER_CHANGED"; filter: SidebarFilter }
  | { type: "SEARCH_CHANGED"; query: string }
  | { type: "NOTE_SELECT_STARTED"; noteId: string }
  | { type: "NOTE_LOADED"; note: Note; attachments: Attachment[] }
  | { type: "NOTE_LOAD_FAILED"; noteId: string; error: string }
  | { type: "NOTE_CREATED"; note: Note }
  | { type: "DRAFT_CHANGED"; title?: string; body?: string }
  | { type: "NOTE_SAVE_STARTED" }
  | { type: "NOTE_SAVED"; note: Note }
  | { type: "NOTE_SAVE_FAILED"; error: string }
  | { type: "NOTE_METADATA_UPDATED"; note: Note }
  | { type: "NOTE_DELETED"; noteId: string }
  | { type: "NOTE_RESTORED"; note: Note }
  | { type: "NOTE_PURGED"; noteId: string }
  | { type: "ATTACHMENTS_LOADED"; noteId: string; attachments: Attachment[] }
  | { type: "EXTERNAL_NOTE_UPDATED"; note: Note }
  | { type: "EXTERNAL_CONFLICT_RELOAD" }
  | { type: "EXTERNAL_CONFLICT_KEEP_MINE" }
  | { type: "SIDEBAR_TOGGLED" }
  | { type: "MOBILE_SIDEBAR_SET"; open: boolean }
  | { type: "QUICK_SWITCHER_SET"; open: boolean }
  | { type: "FIND_IN_NOTE_SET"; open: boolean }
  | { type: "AUTO_SORT_CHECKED_TOGGLED" }
  | { type: "FOLDER_DIALOG_SET"; dialog: FolderDialogState }
  | { type: "EMPTY_TRASH_DIALOG_SET"; open: boolean };

export const initialAppState: AppState = {
  filter: { kind: "all" },
  searchQuery: "",
  notes: [],
  folders: [],
  tags: [],
  trashCount: 0,
  libraryAttachments: [],
  libraryTab: "all",
  listStatus: "loading",
  listError: null,
  selectedNoteId: null,
  sidebarOpen: true,
  mobileSidebarOpen: false,
  quickSwitcherOpen: false,
  findInNoteOpen: false,
  autoSortChecked: true,
  emptyTrashDialogOpen: false,
  folderDialog: null,
  editor: { kind: "empty" },
};

function toSummary(note: Note): NoteSummary {
  return {
    id: note.id,
    title: note.title,
    folder: note.folder,
    tags: note.tags,
    pinned: note.pinned,
    snippet: note.snippet,
    attachmentCount: note.attachmentCount,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    trashedAt: note.trashedAt,
  };
}

function upsertSortedSummary(notes: NoteSummary[], summary: NoteSummary): NoteSummary[] {
  const next = [summary, ...notes.filter((n) => n.id !== summary.id)];
  return next.sort((a, b) => {
    if (a.pinned !== b.pinned) {
      return a.pinned ? -1 : 1;
    }
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

export function appReducer(state: AppState, event: AppEvent): AppState {
  switch (event.type) {
    case "WORKSPACE_LOADED":
      return {
        ...state,
        notes: event.notes,
        folders: event.folders,
        tags: event.tags,
        trashCount: event.trashCount,
        libraryAttachments: event.libraryAttachments,
        listStatus: "ready",
        listError: null,
      };

    case "LIBRARY_TAB_CHANGED":
      return {
        ...state,
        libraryTab: event.tab,
      };

    case "NOTES_LOAD_STARTED":
      return {
        ...state,
        listStatus: "loading",
        listError: null,
      };

    case "NOTES_LOADED":
      return {
        ...state,
        notes: event.notes,
        listStatus: "ready",
        listError: null,
      };

    case "NOTES_LOAD_FAILED":
      return {
        ...state,
        listStatus: "error",
        listError: event.error,
      };

    case "FILTER_CHANGED":
      return {
        ...state,
        filter: event.filter,
        mobileSidebarOpen: false,
        selectedNoteId: null,
        editor: { kind: "empty" },
      };

    case "SEARCH_CHANGED":
      return {
        ...state,
        searchQuery: event.query,
      };

    case "NOTE_SELECT_STARTED":
      return {
        ...state,
        selectedNoteId: event.noteId,
        editor: { kind: "loading", noteId: event.noteId },
      };

    case "NOTE_LOADED":
      if (state.selectedNoteId !== event.note.id) {
        return state;
      }
      return {
        ...state,
        editor: {
          kind: "editing",
          note: event.note,
          draftTitle: event.note.title === "Untitled Note" ? "" : event.note.title,
          draftBody: event.note.body,
          titleAuto:
            event.note.title === "Untitled Note" ||
            event.note.title === deriveNoteTitle(event.note.body, ""),
          dirty: false,
          saving: false,
          saveError: null,
          externalConflict: null,
          attachments: event.attachments,
        },
      };

    case "NOTE_LOAD_FAILED":
      if (state.selectedNoteId !== event.noteId) {
        return state;
      }
      return {
        ...state,
        editor: { kind: "empty" },
        listError: event.error,
      };

    case "NOTE_CREATED": {
      const summary = toSummary(event.note);
      return {
        ...state,
        notes: upsertSortedSummary(state.notes, summary),
        selectedNoteId: event.note.id,
        editor: {
          kind: "editing",
          note: event.note,
          draftTitle: event.note.title === "Untitled Note" ? "" : event.note.title,
          draftBody: event.note.body,
          titleAuto: event.note.title === "Untitled Note",
          dirty: false,
          saving: false,
          saveError: null,
          externalConflict: null,
          attachments: [],
        },
      };
    }

    case "DRAFT_CHANGED": {
      if (state.editor.kind !== "editing") {
        return state;
      }
      const nextBody = event.body ?? state.editor.draftBody;
      let nextTitleAuto = state.editor.titleAuto;
      let nextTitle = state.editor.draftTitle;

      if (event.title !== undefined) {
        nextTitle = event.title;
        nextTitleAuto = event.title.trim() === "";
      } else if (event.body !== undefined && state.editor.titleAuto) {
        nextTitle = deriveNoteTitle(nextBody, "");
      }

      const effectiveTitle = nextTitle.trim() === "" ? "Untitled Note" : nextTitle;
      const dirty =
        effectiveTitle !== state.editor.note.title || nextBody !== state.editor.note.body;

      const activeId = state.editor.note.id;
      const optimisticNotes = state.notes.map((n) =>
        n.id === activeId
          ? {
              ...n,
              title: effectiveTitle,
              snippet: makeSnippet(nextBody),
            }
          : n,
      );

      return {
        ...state,
        notes: optimisticNotes,
        editor: {
          ...state.editor,
          draftTitle: nextTitle,
          draftBody: nextBody,
          titleAuto: nextTitleAuto,
          dirty,
          saveError: null,
        },
      };
    }

    case "NOTE_SAVE_STARTED":
      if (state.editor.kind !== "editing") {
        return state;
      }
      return {
        ...state,
        editor: { ...state.editor, saving: true, saveError: null },
      };

    case "NOTE_SAVED": {
      const summary = toSummary(event.note);
      const nextNotes = upsertSortedSummary(state.notes, summary);
      if (state.editor.kind !== "editing" || state.editor.note.id !== event.note.id) {
        return { ...state, notes: nextNotes };
      }
      const stillDirty =
        state.editor.draftTitle !== event.note.title &&
        !(event.note.title === "Untitled Note" && state.editor.draftTitle === "")
          ? true
          : state.editor.draftBody !== event.note.body;
      return {
        ...state,
        notes: nextNotes,
        editor: {
          ...state.editor,
          note: event.note,
          dirty: stillDirty,
          saving: false,
          saveError: null,
        },
      };
    }

    case "NOTE_SAVE_FAILED":
      if (state.editor.kind !== "editing") {
        return state;
      }
      return {
        ...state,
        editor: { ...state.editor, saving: false, saveError: event.error },
      };

    case "NOTE_METADATA_UPDATED": {
      const summary = toSummary(event.note);
      const nextNotes = upsertSortedSummary(state.notes, summary);
      if (state.editor.kind !== "editing" || state.editor.note.id !== event.note.id) {
        return { ...state, notes: nextNotes };
      }
      return {
        ...state,
        notes: nextNotes,
        editor: {
          ...state.editor,
          note: event.note,
        },
      };
    }

    case "NOTE_DELETED":
    case "NOTE_PURGED": {
      const remaining = state.notes.filter((n) => n.id !== event.noteId);
      const isSelected = state.selectedNoteId === event.noteId;
      return {
        ...state,
        notes: remaining,
        selectedNoteId: isSelected ? null : state.selectedNoteId,
        editor: isSelected ? { kind: "empty" } : state.editor,
      };
    }

    case "NOTE_RESTORED": {
      const remaining =
        state.filter.kind === "trash"
          ? state.notes.filter((n) => n.id !== event.note.id)
          : upsertSortedSummary(state.notes, toSummary(event.note));
      const isSelected = state.selectedNoteId === event.note.id;
      return {
        ...state,
        notes: remaining,
        selectedNoteId: isSelected && state.filter.kind === "trash" ? null : state.selectedNoteId,
        editor:
          isSelected && state.filter.kind === "trash"
            ? { kind: "empty" }
            : state.editor.kind === "editing" && state.editor.note.id === event.note.id
              ? { ...state.editor, note: event.note }
              : state.editor,
      };
    }

    case "ATTACHMENTS_LOADED":
      if (state.editor.kind !== "editing" || state.editor.note.id !== event.noteId) {
        return state;
      }
      return {
        ...state,
        editor: {
          ...state.editor,
          attachments: event.attachments,
        },
      };

    case "EXTERNAL_NOTE_UPDATED": {
      if (state.editor.kind !== "editing" || state.editor.note.id !== event.note.id) {
        return {
          ...state,
          notes: upsertSortedSummary(state.notes, toSummary(event.note)),
        };
      }
      if (!state.editor.dirty) {
        return {
          ...state,
          notes: upsertSortedSummary(state.notes, toSummary(event.note)),
          editor: {
            ...state.editor,
            note: event.note,
            draftTitle: event.note.title === "Untitled Note" ? "" : event.note.title,
            draftBody: event.note.body,
            titleAuto:
              event.note.title === "Untitled Note" ||
              event.note.title === deriveNoteTitle(event.note.body, ""),
            dirty: false,
            externalConflict: null,
          },
        };
      }
      return {
        ...state,
        editor: {
          ...state.editor,
          externalConflict: event.note,
        },
      };
    }

    case "EXTERNAL_CONFLICT_RELOAD": {
      if (state.editor.kind !== "editing" || state.editor.externalConflict === null) {
        return state;
      }
      const ext = state.editor.externalConflict;
      return {
        ...state,
        notes: upsertSortedSummary(state.notes, toSummary(ext)),
        editor: {
          ...state.editor,
          note: ext,
          draftTitle: ext.title === "Untitled Note" ? "" : ext.title,
          draftBody: ext.body,
          titleAuto: ext.title === "Untitled Note" || ext.title === deriveNoteTitle(ext.body, ""),
          dirty: false,
          externalConflict: null,
        },
      };
    }

    case "EXTERNAL_CONFLICT_KEEP_MINE":
      if (state.editor.kind !== "editing") {
        return state;
      }
      return {
        ...state,
        editor: {
          ...state.editor,
          externalConflict: null,
        },
      };

    case "SIDEBAR_TOGGLED":
      return { ...state, sidebarOpen: !state.sidebarOpen };

    case "MOBILE_SIDEBAR_SET":
      return { ...state, mobileSidebarOpen: event.open };

    case "QUICK_SWITCHER_SET":
      return { ...state, quickSwitcherOpen: event.open };

    case "FIND_IN_NOTE_SET":
      return { ...state, findInNoteOpen: event.open };

    case "AUTO_SORT_CHECKED_TOGGLED":
      return { ...state, autoSortChecked: !state.autoSortChecked };

    case "FOLDER_DIALOG_SET":
      return { ...state, folderDialog: event.dialog };

    case "EMPTY_TRASH_DIALOG_SET":
      return { ...state, emptyTrashDialogOpen: event.open };
  }
}
