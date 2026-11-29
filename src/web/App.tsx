import type { Editor } from "@tiptap/react";
import {
  Check,
  File as FileIcon,
  FileText,
  Folder,
  FolderInput,
  FolderPlus,
  Hash,
  Image as ImageIcon,
  Menu,
  MoreHorizontal,
  PanelLeft,
  Paperclip,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  Search,
  SquarePen,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useReducer, useRef } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Kbd } from "@/components/ui/kbd";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  ApiErrorResponseSchema,
  AttachmentSchema,
  AttachmentWithNoteSchema,
  FolderSummarySchema,
  NoteSchema,
  NoteSummarySchema,
  TagSummarySchema,
} from "../shared/schemas.js";
import { LibraryView } from "./components/LibraryView.js";
import { NoteEditor } from "./components/NoteEditor.js";
import { groupNotesByDate } from "./dateGroups.js";
import { type AppState, appReducer, initialAppState, type SidebarFilter } from "./state.js";

const NotesListResponseSchema = z.object({ notes: z.array(NoteSummarySchema) });
const NoteResponseSchema = z.object({ note: NoteSchema });
const FoldersResponseSchema = z.object({ folders: z.array(FolderSummarySchema) });
const TagsResponseSchema = z.object({ tags: z.array(TagSummarySchema) });
const AttachmentsResponseSchema = z.object({ attachments: z.array(AttachmentSchema) });
const AllAttachmentsResponseSchema = z.object({
  attachments: z.array(AttachmentWithNoteSchema),
});
const AttachmentResponseSchema = z.object({ attachment: AttachmentSchema });

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatListDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  const now = new Date();
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (isToday) {
    return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function formatEditorTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString(undefined, {
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

async function readApiError(res: Response): Promise<string> {
  try {
    const json: unknown = await res.json();
    const parsed = ApiErrorResponseSchema.safeParse(json);
    if (parsed.success) {
      return parsed.data.error.message;
    }
  } catch {
    // ignore JSON parse failure
  }
  return `Request failed (${res.status})`;
}

function buildNotesQuery(filter: SidebarFilter, searchQuery: string): string {
  const params = new URLSearchParams();
  if (searchQuery.trim() !== "") {
    params.set("q", searchQuery.trim());
  } else if (filter.kind === "folder") {
    params.set("folder", filter.path);
  } else if (filter.kind === "tag") {
    params.set("tag", filter.name);
  } else if (filter.kind === "trash") {
    params.set("onlyTrashed", "true");
  }
  const qs = params.toString();
  return qs === "" ? "/api/notes" : `/api/notes?${qs}`;
}

function filterTitle(filter: SidebarFilter, searchQuery: string): string {
  if (searchQuery.trim() !== "") {
    return "Search Results";
  }
  switch (filter.kind) {
    case "all":
      return "All Notes";
    case "library":
      return "Library";
    case "folder": {
      const parts = filter.path.split("/");
      return parts[parts.length - 1] ?? filter.path;
    }
    case "tag":
      return `#${filter.name}`;
    case "trash":
      return "Trash";
  }
}

export function App() {
  const [state, dispatch] = useReducer(appReducer, initialAppState);
  const stateRef = useRef<AppState>(state);
  stateRef.current = state;

  const editorRef = useRef<Editor | null>(null);
  const editorPaneRef = useRef<HTMLDivElement | null>(null);
  const dockHostRef = useRef<HTMLDivElement | null>(null);
  const titleInputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const tagInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const clientIdRef = useRef<string>(crypto.randomUUID());
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const maxWaitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightSaveRef = useRef<boolean>(false);
  const pendingSaveRef = useRef<{ noteId: string; title: string; body: string } | null>(null);
  const focusBodyOnReadyRef = useRef<boolean>(false);

  const refreshWorkspace = useCallback(async (filter: SidebarFilter, searchQuery: string) => {
    try {
      const [notesRes, foldersRes, tagsRes, trashRes, allAttachmentsRes] = await Promise.all([
        fetch(buildNotesQuery(filter, searchQuery)),
        fetch("/api/folders"),
        fetch("/api/tags"),
        fetch("/api/trash"),
        fetch("/api/attachments"),
      ]);
      if (!notesRes.ok) {
        throw new Error(await readApiError(notesRes));
      }
      const notesJson = NotesListResponseSchema.parse(await notesRes.json());
      const foldersJson = foldersRes.ok
        ? FoldersResponseSchema.parse(await foldersRes.json())
        : { folders: [] };
      const tagsJson = tagsRes.ok ? TagsResponseSchema.parse(await tagsRes.json()) : { tags: [] };
      const trashJson = trashRes.ok
        ? NotesListResponseSchema.parse(await trashRes.json())
        : { notes: [] };
      const allAttachmentsJson = allAttachmentsRes.ok
        ? AllAttachmentsResponseSchema.parse(await allAttachmentsRes.json())
        : { attachments: [] };

      dispatch({
        type: "WORKSPACE_LOADED",
        notes: notesJson.notes,
        folders: foldersJson.folders,
        tags: tagsJson.tags,
        trashCount: trashJson.notes.length,
        libraryAttachments: allAttachmentsJson.attachments,
      });
    } catch (err) {
      dispatch({
        type: "NOTES_LOAD_FAILED",
        error: err instanceof Error ? err.message : "Failed to load notes",
      });
    }
  }, []);

  useEffect(() => {
    void refreshWorkspace(state.filter, state.searchQuery);
  }, [state.filter, state.searchQuery, refreshWorkspace]);

  // SSE realtime sync (ignoring self-echoes via clientId)
  useEffect(() => {
    const source = new EventSource("/api/events");
    const handleEvent = (rawEvent: Event) => {
      if (rawEvent instanceof MessageEvent && typeof rawEvent.data === "string") {
        try {
          const evtData = JSON.parse(rawEvent.data) as { clientId?: string };
          if (evtData.clientId === clientIdRef.current) {
            return;
          }
        } catch {
          // ignore non-JSON SSE payloads
        }
      }
      const current = stateRef.current;
      void refreshWorkspace(current.filter, current.searchQuery);
      if (current.editor.kind === "editing") {
        const activeEditor = current.editor;
        const activeId = activeEditor.note.id;
        void fetch(`/api/notes/${encodeURIComponent(activeId)}`)
          .then(async (res) => {
            if (!res.ok) {
              return;
            }
            const parsed = NoteResponseSchema.parse(await res.json());
            const latest = parsed.note;
            if (
              latest.body !== activeEditor.note.body ||
              latest.title !== activeEditor.note.title ||
              latest.updatedAt !== activeEditor.note.updatedAt
            ) {
              dispatch({ type: "EXTERNAL_NOTE_UPDATED", note: latest });
            }
          })
          .catch(() => {
            // ignore transient SSE fetch errors
          });
      }
    };

    const eventTypes = [
      "note:created",
      "note:updated",
      "note:deleted",
      "note:restored",
      "note:purged",
      "folder:changed",
      "trash:emptied",
      "vault:reconciled",
    ];
    for (const evt of eventTypes) {
      source.addEventListener(evt, handleEvent);
    }
    return () => {
      source.close();
    };
  }, [refreshWorkspace]);

  const handleCreateNote = useCallback(async () => {
    const current = stateRef.current;
    const targetFolder = current.filter.kind === "folder" ? current.filter.path : null;
    const targetTags = current.filter.kind === "tag" ? [current.filter.name] : [];
    try {
      const res = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Untitled Note",
          body: "",
          folder: targetFolder,
          tags: targetTags,
        }),
      });
      if (!res.ok) {
        throw new Error(await readApiError(res));
      }
      const parsed = NoteResponseSchema.parse(await res.json());
      if (current.filter.kind === "trash") {
        dispatch({ type: "FILTER_CHANGED", filter: { kind: "all" } });
      }
      focusBodyOnReadyRef.current = true;
      dispatch({ type: "NOTE_CREATED", note: parsed.note });
      requestAnimationFrame(() => {
        if (editorRef.current && focusBodyOnReadyRef.current) {
          focusBodyOnReadyRef.current = false;
          editorRef.current.commands.focus("start");
        }
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create note");
    }
  }, []);

  // Handle `/?new=1` deep-link from system tray "New Note"
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("new") === "1") {
      params.delete("new");
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
      window.history.replaceState(null, "", nextUrl);
      void handleCreateNote();
    }
  }, [handleCreateNote]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        dispatch({
          type: "QUICK_SWITCHER_SET",
          open: !stateRef.current.quickSwitcherOpen,
        });
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        void handleCreateNote();
      } else if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        e.preventDefault();
        dispatch({ type: "SIDEBAR_TOGGLED" });
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        if (stateRef.current.editor.kind === "editing") {
          e.preventDefault();
          dispatch({ type: "FIND_IN_NOTE_SET", open: !stateRef.current.findInNoteOpen });
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleCreateNote]);

  const flushSave = useCallback((keepalive = false) => {
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (maxWaitTimerRef.current !== null) {
      clearTimeout(maxWaitTimerRef.current);
      maxWaitTimerRef.current = null;
    }

    const next = pendingSaveRef.current;
    if (!next || inFlightSaveRef.current) {
      return;
    }
    pendingSaveRef.current = null;
    inFlightSaveRef.current = true;
    dispatch({ type: "NOTE_SAVE_STARTED" });

    void fetch(`/api/notes/${encodeURIComponent(next.noteId)}`, {
      method: "PATCH",
      keepalive,
      headers: {
        "Content-Type": "application/json",
        "X-Notebox-Client": clientIdRef.current,
      },
      body: JSON.stringify({
        title: next.title.trim() === "" ? "Untitled Note" : next.title,
        body: next.body,
      }),
    })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(await readApiError(res));
        }
        const parsed = NoteResponseSchema.parse(await res.json());
        dispatch({ type: "NOTE_SAVED", note: parsed.note });
      })
      .catch((err) => {
        dispatch({
          type: "NOTE_SAVE_FAILED",
          error: err instanceof Error ? err.message : "Failed to save note",
        });
      })
      .finally(() => {
        inFlightSaveRef.current = false;
        if (pendingSaveRef.current !== null) {
          flushSave();
        }
      });
  }, []);

  // Near-instant single-flight coalesced auto-save (150ms trailing + 500ms maxWait)
  useEffect(() => {
    if (
      state.editor.kind !== "editing" ||
      !state.editor.dirty ||
      state.editor.note.trashedAt !== null
    ) {
      return;
    }

    pendingSaveRef.current = {
      noteId: state.editor.note.id,
      title: state.editor.draftTitle,
      body: state.editor.draftBody,
    };

    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = setTimeout(() => {
      flushSave();
    }, 150);

    if (maxWaitTimerRef.current === null) {
      maxWaitTimerRef.current = setTimeout(() => {
        flushSave();
      }, 500);
    }
  }, [state.editor, flushSave]);

  // Flush pending edits on tab hide or page close
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flushSave(true);
      }
    };
    const onPageHide = () => {
      flushSave(true);
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [flushSave]);

  async function handleSelectNote(noteId: string) {
    flushSave();
    dispatch({ type: "NOTE_SELECT_STARTED", noteId });
    try {
      const [noteRes, attRes] = await Promise.all([
        fetch(`/api/notes/${encodeURIComponent(noteId)}`),
        fetch(`/api/notes/${encodeURIComponent(noteId)}/attachments`),
      ]);
      if (!noteRes.ok) {
        throw new Error(await readApiError(noteRes));
      }
      const parsedNote = NoteResponseSchema.parse(await noteRes.json());
      const parsedAtt = attRes.ok
        ? AttachmentsResponseSchema.parse(await attRes.json())
        : { attachments: [] };
      dispatch({
        type: "NOTE_LOADED",
        note: parsedNote.note,
        attachments: parsedAtt.attachments,
      });
    } catch (err) {
      dispatch({
        type: "NOTE_LOAD_FAILED",
        noteId,
        error: err instanceof Error ? err.message : "Failed to load note",
      });
    }
  }

  async function handleTogglePin(noteId: string, pinned: boolean) {
    try {
      const endpoint = pinned ? "unpin" : "pin";
      const res = await fetch(`/api/notes/${encodeURIComponent(noteId)}/${endpoint}`, {
        method: "POST",
      });
      if (!res.ok) {
        throw new Error(await readApiError(res));
      }
      const parsed = NoteResponseSchema.parse(await res.json());
      dispatch({ type: "NOTE_METADATA_UPDATED", note: parsed.note });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update pin");
    }
  }

  async function handleMoveNote(noteId: string, folder: string | null) {
    try {
      const res = await fetch(`/api/notes/${encodeURIComponent(noteId)}/move`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder }),
      });
      if (!res.ok) {
        throw new Error(await readApiError(res));
      }
      const parsed = NoteResponseSchema.parse(await res.json());
      dispatch({ type: "NOTE_METADATA_UPDATED", note: parsed.note });
      void refreshWorkspace(state.filter, state.searchQuery);
      toast.success(`Moved to ${folder ?? "All Notes"}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to move note");
    }
  }

  async function handleDeleteNote(noteId: string) {
    try {
      const res = await fetch(`/api/notes/${encodeURIComponent(noteId)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        throw new Error(await readApiError(res));
      }
      dispatch({ type: "NOTE_DELETED", noteId });
      void refreshWorkspace(state.filter, state.searchQuery);
      toast.success("Moved to Trash");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to delete note");
    }
  }

  async function handleRestoreNote(noteId: string) {
    try {
      const res = await fetch(`/api/notes/${encodeURIComponent(noteId)}/restore`, {
        method: "POST",
      });
      if (!res.ok) {
        throw new Error(await readApiError(res));
      }
      const parsed = NoteResponseSchema.parse(await res.json());
      dispatch({ type: "NOTE_RESTORED", note: parsed.note });
      void refreshWorkspace(state.filter, state.searchQuery);
      toast.success("Note restored");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to restore note");
    }
  }

  async function handlePurgeNote(noteId: string) {
    try {
      const res = await fetch(`/api/notes/${encodeURIComponent(noteId)}/purge`, {
        method: "DELETE",
      });
      if (!res.ok) {
        throw new Error(await readApiError(res));
      }
      dispatch({ type: "NOTE_PURGED", noteId });
      void refreshWorkspace(state.filter, state.searchQuery);
      toast.success("Note permanently deleted");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to purge note");
    }
  }

  async function handleEmptyTrash() {
    try {
      const res = await fetch("/api/trash/empty", { method: "POST" });
      if (!res.ok) {
        throw new Error(await readApiError(res));
      }
      dispatch({ type: "EMPTY_TRASH_DIALOG_SET", open: false });
      void refreshWorkspace(state.filter, state.searchQuery);
      toast.success("Trash emptied");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to empty trash");
    }
  }

  async function handleAddTag(noteId: string, rawTag: string) {
    const tag = rawTag.replace(/^#+/, "").trim();
    if (tag === "") {
      return;
    }
    try {
      const res = await fetch(`/api/notes/${encodeURIComponent(noteId)}/tags`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tag }),
      });
      if (!res.ok) {
        throw new Error(await readApiError(res));
      }
      const parsed = NoteResponseSchema.parse(await res.json());
      dispatch({ type: "NOTE_METADATA_UPDATED", note: parsed.note });
      if (tagInputRef.current) {
        tagInputRef.current.value = "";
      }
      void refreshWorkspace(state.filter, state.searchQuery);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to add tag");
    }
  }

  async function handleRemoveTag(noteId: string, tag: string) {
    try {
      const res = await fetch(
        `/api/notes/${encodeURIComponent(noteId)}/tags/${encodeURIComponent(tag)}`,
        { method: "DELETE" },
      );
      if (!res.ok) {
        throw new Error(await readApiError(res));
      }
      const parsed = NoteResponseSchema.parse(await res.json());
      dispatch({ type: "NOTE_METADATA_UPDATED", note: parsed.note });
      void refreshWorkspace(state.filter, state.searchQuery);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to remove tag");
    }
  }

  async function handleAttachFiles(files: File[]) {
    if (state.editor.kind !== "editing") {
      return;
    }
    const noteId = state.editor.note.id;
    for (const file of files) {
      const formData = new FormData();
      formData.append("file", file);
      try {
        const res = await fetch(`/api/notes/${encodeURIComponent(noteId)}/attachments`, {
          method: "POST",
          body: formData,
        });
        if (!res.ok) {
          throw new Error(await readApiError(res));
        }
        const parsed = AttachmentResponseSchema.parse(await res.json());
        const att = parsed.attachment;
        if (att.mimeType.startsWith("image/") && editorRef.current) {
          editorRef.current.chain().focus().setImage({ src: att.url, alt: att.filename }).run();
        } else if (editorRef.current) {
          editorRef.current
            .chain()
            .focus()
            .insertContent([
              {
                type: "attachmentCard",
                attrs: { src: att.url, filename: att.filename },
              },
              { type: "paragraph" },
            ])
            .run();
        }
        const listRes = await fetch(`/api/notes/${encodeURIComponent(noteId)}/attachments`);
        if (listRes.ok) {
          const listParsed = AttachmentsResponseSchema.parse(await listRes.json());
          dispatch({ type: "ATTACHMENTS_LOADED", noteId, attachments: listParsed.attachments });
        }
        toast.success(`Attached ${att.filename}`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Failed to attach file");
      }
    }
  }

  async function handleFolderDialogSubmit() {
    const dialog = state.folderDialog;
    if (!dialog) {
      return;
    }
    const value = folderInputRef.current?.value.trim() ?? "";
    try {
      if (dialog.kind === "create") {
        if (value === "") {
          return;
        }
        const fullPath = dialog.parent ? `${dialog.parent}/${value}` : value;
        const res = await fetch("/api/folders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: fullPath }),
        });
        if (!res.ok) {
          throw new Error(await readApiError(res));
        }
        toast.success(`Created folder "${value}"`);
      } else if (dialog.kind === "rename") {
        if (value === "") {
          return;
        }
        const res = await fetch("/api/folders/rename", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ from: dialog.folder.path, toName: value }),
        });
        if (!res.ok) {
          throw new Error(await readApiError(res));
        }
        toast.success(`Renamed to "${value}"`);
      } else if (dialog.kind === "delete") {
        const res = await fetch(`/api/folders?path=${encodeURIComponent(dialog.folder.path)}`, {
          method: "DELETE",
        });
        if (!res.ok) {
          throw new Error(await readApiError(res));
        }
        if (
          state.filter.kind === "folder" &&
          (state.filter.path === dialog.folder.path ||
            state.filter.path.startsWith(`${dialog.folder.path}/`))
        ) {
          dispatch({ type: "FILTER_CHANGED", filter: { kind: "all" } });
        }
        toast.success(`Deleted folder "${dialog.folder.name}"`);
      }
      dispatch({ type: "FOLDER_DIALOG_SET", dialog: null });
      void refreshWorkspace(state.filter, state.searchQuery);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Folder action failed");
    }
  }

  const visibleListNotes =
    state.filter.kind === "library"
      ? state.notes.filter((n) => n.attachmentCount > 0)
      : state.notes;

  const { pinned: pinnedNotes, groups: dateGroups } = groupNotesByDate(visibleListNotes, {
    includePinned: state.filter.kind !== "trash",
  });

  const sidebarContent = (
    <div className="apple-sidebar-glass flex h-full flex-col select-none">
      <div className="flex h-12 shrink-0 items-center justify-between px-3">
        <span className="text-sm font-semibold tracking-tight text-foreground">Notebox</span>
        <div className="flex items-center gap-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label="New Folder"
                size="icon-xs"
                variant="ghost"
                onClick={() =>
                  dispatch({ type: "FOLDER_DIALOG_SET", dialog: { kind: "create", parent: null } })
                }
              >
                <FolderPlus />
              </Button>
            </TooltipTrigger>
            <TooltipContent>New Folder</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label="Hide sidebar"
                className="hidden md:inline-flex"
                size="icon-xs"
                variant="ghost"
                onClick={() => dispatch({ type: "SIDEBAR_TOGGLED" })}
              >
                <PanelLeft />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Toggle Sidebar</TooltipContent>
          </Tooltip>
        </div>
      </div>

      <Separator />

      <ScrollArea className="flex-1 px-2 py-2.5">
        <div className="flex flex-col gap-4">
          {/* Library */}
          <div className="flex flex-col gap-0.5">
            <Button
              className="w-full justify-between px-2.5"
              size="sm"
              variant={state.filter.kind === "all" ? "secondary" : "ghost"}
              onClick={() => dispatch({ type: "FILTER_CHANGED", filter: { kind: "all" } })}
            >
              <span className="flex items-center gap-2">
                <FileText
                  className={state.filter.kind === "all" ? "text-primary" : "text-muted-foreground"}
                />
                <span>All Notes</span>
              </span>
            </Button>

            <Button
              className="w-full justify-between px-2.5"
              size="sm"
              variant={state.filter.kind === "library" ? "secondary" : "ghost"}
              onClick={() => dispatch({ type: "FILTER_CHANGED", filter: { kind: "library" } })}
            >
              <span className="flex items-center gap-2">
                <Paperclip
                  className={
                    state.filter.kind === "library" ? "text-primary" : "text-muted-foreground"
                  }
                />
                <span>Library</span>
              </span>
              {state.libraryAttachments.length > 0 && (
                <Badge className="tabular-nums" variant="secondary">
                  {state.libraryAttachments.length}
                </Badge>
              )}
            </Button>

            <Button
              className="w-full justify-between px-2.5"
              size="sm"
              variant={state.filter.kind === "trash" ? "secondary" : "ghost"}
              onClick={() => dispatch({ type: "FILTER_CHANGED", filter: { kind: "trash" } })}
            >
              <span className="flex items-center gap-2">
                <Trash2
                  className={
                    state.filter.kind === "trash" ? "text-primary" : "text-muted-foreground"
                  }
                />
                <span>Trash</span>
              </span>
              {state.trashCount > 0 && (
                <Badge className="tabular-nums" variant="secondary">
                  {state.trashCount}
                </Badge>
              )}
            </Button>
          </div>

          {/* Folders */}
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between px-2.5">
              <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                Folders
              </span>
            </div>
            {state.folders.length === 0 ? (
              <p className="px-2.5 py-1 text-xs text-muted-foreground">No folders yet</p>
            ) : (
              <div className="flex flex-col gap-0.5">
                {state.folders.map((folder) => {
                  const depth = folder.path.split("/").length - 1;
                  const isActive =
                    state.filter.kind === "folder" && state.filter.path === folder.path;
                  return (
                    <ContextMenu key={folder.path}>
                      <ContextMenuTrigger asChild>
                        <div className="group flex items-center">
                          <Button
                            className="flex-1 justify-between px-2.5"
                            size="sm"
                            style={{ paddingLeft: `${10 + depth * 14}px` }}
                            variant={isActive ? "secondary" : "ghost"}
                            onClick={() =>
                              dispatch({
                                type: "FILTER_CHANGED",
                                filter: { kind: "folder", path: folder.path },
                              })
                            }
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <Folder
                                className={
                                  isActive
                                    ? "shrink-0 text-primary"
                                    : "shrink-0 text-muted-foreground"
                                }
                              />
                              <span className="truncate">{folder.name}</span>
                            </span>
                            {folder.noteCount > 0 && (
                              <span className="tabular-nums text-xs text-muted-foreground">
                                {folder.noteCount}
                              </span>
                            )}
                          </Button>
                        </div>
                      </ContextMenuTrigger>
                      <ContextMenuContent>
                        <ContextMenuGroup>
                          <ContextMenuItem
                            onSelect={() =>
                              dispatch({
                                type: "FOLDER_DIALOG_SET",
                                dialog: { kind: "create", parent: folder.path },
                              })
                            }
                          >
                            New Subfolder
                          </ContextMenuItem>
                          <ContextMenuItem
                            onSelect={() =>
                              dispatch({
                                type: "FOLDER_DIALOG_SET",
                                dialog: { kind: "rename", folder },
                              })
                            }
                          >
                            Rename
                          </ContextMenuItem>
                          <ContextMenuItem
                            variant="destructive"
                            onSelect={() =>
                              dispatch({
                                type: "FOLDER_DIALOG_SET",
                                dialog: { kind: "delete", folder },
                              })
                            }
                          >
                            Delete Folder
                          </ContextMenuItem>
                        </ContextMenuGroup>
                      </ContextMenuContent>
                    </ContextMenu>
                  );
                })}
              </div>
            )}
          </div>

          {/* Tags */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between px-2.5">
              <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                Tags
              </span>
              {state.editor.kind === "editing" && state.editor.note.trashedAt === null && (
                <Popover>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <PopoverTrigger asChild>
                        <Button aria-label="Create or add tag" size="icon-xs" variant="ghost">
                          <Plus />
                        </Button>
                      </PopoverTrigger>
                    </TooltipTrigger>
                    <TooltipContent>Add tag to active note</TooltipContent>
                  </Tooltip>
                  <PopoverContent align="start" className="w-60 p-2.5">
                    <div className="flex flex-col gap-2">
                      <span className="text-xs font-semibold">New Tag</span>
                      <div className="flex gap-1.5">
                        <Input
                          aria-label="New tag name"
                          placeholder="e.g. projects"
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && state.editor.kind === "editing") {
                              e.preventDefault();
                              void handleAddTag(state.editor.note.id, e.currentTarget.value);
                              e.currentTarget.value = "";
                            }
                          }}
                        />
                      </div>
                    </div>
                  </PopoverContent>
                </Popover>
              )}
            </div>
            {state.tags.length === 0 ? (
              <p className="px-2.5 py-0.5 text-xs text-muted-foreground">Type #tag in any note</p>
            ) : (
              <div className="flex flex-wrap gap-1.5 px-2.5">
                {state.tags.map((t) => {
                  const isActive = state.filter.kind === "tag" && state.filter.name === t.name;
                  return (
                    <Badge
                      key={t.name}
                      className="cursor-pointer tabular-nums"
                      variant={isActive ? "default" : "secondary"}
                      onClick={() =>
                        dispatch({
                          type: "FILTER_CHANGED",
                          filter: isActive ? { kind: "all" } : { kind: "tag", name: t.name },
                        })
                      }
                    >
                      <Hash />
                      {t.name}
                    </Badge>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </ScrollArea>

      <Separator />

      <div className="flex items-center justify-between px-3 py-2 text-xs text-muted-foreground">
        <span>Quick Switch</span>
        <Kbd>⌘K</Kbd>
      </div>
    </div>
  );

  function renderNoteRow(note: (typeof state.notes)[number]) {
    const isSelected = state.selectedNoteId === note.id;
    return (
      <ContextMenu key={note.id}>
        <ContextMenuTrigger asChild>
          <button
            className={`group flex w-full min-w-0 flex-col gap-1 overflow-hidden rounded-[10px] px-3 py-2.5 text-left transition-colors ${
              isSelected
                ? "bg-primary/20 text-foreground ring-1 ring-primary/35"
                : "text-foreground hover:bg-white/[0.05]"
            }`}
            type="button"
            onClick={() => void handleSelectNote(note.id)}
          >
            <div className="flex w-full min-w-0 items-baseline justify-between gap-2">
              <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">
                {note.title}
              </span>
              <span className="tabular-nums shrink-0 text-[11px] text-muted-foreground">
                {formatListDate(note.updatedAt)}
              </span>
            </div>
            <p className="line-clamp-2 w-full break-words text-xs leading-relaxed text-muted-foreground">
              {note.snippet || "No additional text"}
            </p>
            {(note.tags.length > 0 || note.attachmentCount > 0 || note.folder !== null) && (
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                {note.folder !== null && state.filter.kind === "all" && (
                  <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Folder className="size-3" />
                    {note.folder}
                  </span>
                )}
                {note.attachmentCount > 0 && (
                  <span className="flex items-center gap-0.5 text-[11px] text-muted-foreground">
                    <Paperclip className="size-3" />
                    <span className="tabular-nums">{note.attachmentCount}</span>
                  </span>
                )}
                {note.tags.slice(0, 3).map((tag) => (
                  <Badge key={tag} className="px-1.5 py-0 text-[10px]" variant="secondary">
                    #{tag}
                  </Badge>
                ))}
              </div>
            )}
          </button>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuGroup>
            {note.trashedAt === null ? (
              <>
                <ContextMenuItem onSelect={() => void handleTogglePin(note.id, note.pinned)}>
                  {note.pinned ? "Unpin Note" : "Pin Note"}
                </ContextMenuItem>
                <ContextMenuItem
                  variant="destructive"
                  onSelect={() => void handleDeleteNote(note.id)}
                >
                  Move to Trash
                </ContextMenuItem>
              </>
            ) : (
              <>
                <ContextMenuItem onSelect={() => void handleRestoreNote(note.id)}>
                  Restore Note
                </ContextMenuItem>
                <ContextMenuItem
                  variant="destructive"
                  onSelect={() => void handlePurgeNote(note.id)}
                >
                  Delete Permanently
                </ContextMenuItem>
              </>
            )}
          </ContextMenuGroup>
        </ContextMenuContent>
      </ContextMenu>
    );
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-background text-foreground">
      {/* Mobile Sidebar Sheet */}
      <Sheet
        open={state.mobileSidebarOpen}
        onOpenChange={(open) => dispatch({ type: "MOBILE_SIDEBAR_SET", open })}
      >
        <SheetContent className="w-72 p-0" side="left">
          <SheetTitle className="sr-only">Navigation Sidebar</SheetTitle>
          {sidebarContent}
        </SheetContent>
      </Sheet>

      <ResizablePanelGroup className="h-full w-full" orientation="horizontal">
        {state.sidebarOpen && (
          <>
            <ResizablePanel
              className="hidden md:block"
              defaultSize="220px"
              maxSize="320px"
              minSize="180px"
            >
              {sidebarContent}
            </ResizablePanel>
            <ResizableHandle className="hidden md:flex" />
          </>
        )}

        {/* Middle Note List */}
        <ResizablePanel defaultSize="280px" maxSize="420px" minSize="220px">
          <div className="flex h-full flex-col bg-card">
            <header className="flex h-12 shrink-0 items-center justify-between px-3">
              <div className="flex min-w-0 items-center gap-1.5">
                <Button
                  aria-label="Open navigation"
                  className="md:hidden"
                  size="icon-xs"
                  variant="ghost"
                  onClick={() => dispatch({ type: "MOBILE_SIDEBAR_SET", open: true })}
                >
                  <Menu />
                </Button>
                {!state.sidebarOpen && (
                  <Button
                    aria-label="Show sidebar"
                    className="hidden md:inline-flex"
                    size="icon-xs"
                    variant="ghost"
                    onClick={() => dispatch({ type: "SIDEBAR_TOGGLED" })}
                  >
                    <PanelLeft />
                  </Button>
                )}
                <h1 className="truncate text-sm font-semibold tracking-tight">
                  {filterTitle(state.filter, state.searchQuery)}
                </h1>
                <span className="tabular-nums text-xs text-muted-foreground">
                  {visibleListNotes.length}
                </span>
              </div>

              <div className="flex items-center gap-1">
                {state.filter.kind === "trash" && state.notes.length > 0 && (
                  <Button
                    size="xs"
                    variant="destructive"
                    onClick={() => dispatch({ type: "EMPTY_TRASH_DIALOG_SET", open: true })}
                  >
                    Empty
                  </Button>
                )}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label="New Note"
                      className="text-muted-foreground hover:text-primary"
                      size="icon-sm"
                      variant="ghost"
                      onClick={() => void handleCreateNote()}
                    >
                      <SquarePen />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>New Note (⌘N)</TooltipContent>
                </Tooltip>
              </div>
            </header>

            <div className="px-3 pb-2.5">
              <InputGroup>
                <InputGroupAddon align="inline-start">
                  <Search />
                </InputGroupAddon>
                <InputGroupInput
                  aria-label="Search notes"
                  placeholder="Search"
                  value={state.searchQuery}
                  onChange={(e) => dispatch({ type: "SEARCH_CHANGED", query: e.target.value })}
                />
                {state.searchQuery !== "" && (
                  <InputGroupAddon align="inline-end">
                    <Button
                      aria-label="Clear search"
                      size="icon-xs"
                      variant="ghost"
                      onClick={() => dispatch({ type: "SEARCH_CHANGED", query: "" })}
                    >
                      <X />
                    </Button>
                  </InputGroupAddon>
                )}
              </InputGroup>
            </div>

            <Separator />

            <ScrollArea className="flex-1">
              <div className="flex flex-col gap-1 p-2">
                {state.listStatus === "loading" && (
                  <div className="flex items-center justify-center py-10">
                    <Spinner />
                  </div>
                )}

                {state.listError !== null && (
                  <Alert variant="destructive">
                    <AlertDescription>{state.listError}</AlertDescription>
                  </Alert>
                )}

                {state.listStatus === "ready" && state.notes.length === 0 && (
                  <Empty className="py-12">
                    <EmptyHeader>
                      <EmptyTitle>No Notes</EmptyTitle>
                      <EmptyDescription>
                        {state.searchQuery
                          ? "No notes match your search."
                          : state.filter.kind === "trash"
                            ? "Trash is empty."
                            : "Create a note to get started."}
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                )}

                {pinnedNotes.length > 0 && (
                  <div className="mb-2 flex flex-col gap-0.5">
                    <span className="px-3 py-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                      Pinned
                    </span>
                    {pinnedNotes.map(renderNoteRow)}
                    {dateGroups.length > 0 && <Separator className="my-1.5" />}
                  </div>
                )}

                {dateGroups.map((group) => (
                  <div key={group.label} className="mb-2 flex flex-col gap-0.5">
                    <span className="px-3 py-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                      {group.label}
                    </span>
                    {group.notes.map(renderNoteRow)}
                  </div>
                ))}
              </div>
            </ScrollArea>
          </div>
        </ResizablePanel>

        <ResizableHandle />

        {/* Right Editor Pane */}
        <ResizablePanel minSize="320px">
          <main className="flex h-full flex-col overflow-hidden bg-background">
            {state.editor.kind === "empty" && state.filter.kind === "library" && (
              <LibraryView
                attachments={state.libraryAttachments}
                tab={state.libraryTab}
                onOpenNote={(noteId) => void handleSelectNote(noteId)}
                onTabChange={(tab) => dispatch({ type: "LIBRARY_TAB_CHANGED", tab })}
              />
            )}

            {state.editor.kind === "empty" && state.filter.kind !== "library" && (
              <Empty className="flex-1">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <SquarePen className="text-primary" />
                  </EmptyMedia>
                  <EmptyTitle>Select a note</EmptyTitle>
                  <EmptyDescription>
                    Choose a note from the list or press <Kbd>⌘N</Kbd> to start writing.
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button onClick={() => void handleCreateNote()}>
                    <SquarePen data-icon="inline-start" />
                    New Note
                  </Button>
                </EmptyContent>
              </Empty>
            )}

            {state.editor.kind === "loading" && (
              <div className="flex flex-1 items-center justify-center">
                <Spinner />
              </div>
            )}

            {state.editor.kind === "editing" && (
              <section
                ref={editorPaneRef}
                aria-label="Note editor"
                className="relative flex h-full flex-col overflow-hidden transition-colors data-[drag-over=true]:bg-primary/[0.03] data-[drag-over=true]:ring-2 data-[drag-over=true]:ring-primary/50 data-[drag-over=true]:ring-inset"
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    editorPaneRef.current?.removeAttribute("data-drag-over");
                  }
                }}
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes("Files")) {
                    e.preventDefault();
                    editorPaneRef.current?.setAttribute("data-drag-over", "true");
                  }
                }}
                onDrop={(e) => {
                  editorPaneRef.current?.removeAttribute("data-drag-over");
                  const files = Array.from(e.dataTransfer.files);
                  if (files.length > 0 && state.editor.kind === "editing") {
                    const target = e.target as HTMLElement | null;
                    if (!target?.closest(".tiptap")) {
                      e.preventDefault();
                      void handleAttachFiles(files);
                    }
                  }
                }}
              >
                {/* Editor Top Bar */}
                <header className="relative flex h-12 shrink-0 items-center justify-between border-b border-border px-4">
                  <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                    {state.editor.saving && <span>Saving…</span>}
                    {state.editor.saveError !== null && (
                      <span className="text-destructive">{state.editor.saveError}</span>
                    )}
                  </div>

                  <span className="tabular-nums pointer-events-none absolute left-1/2 -translate-x-1/2 text-xs text-muted-foreground">
                    {formatEditorTimestamp(state.editor.note.updatedAt)}
                  </span>

                  {state.editor.note.trashedAt !== null ? (
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => {
                          if (state.editor.kind === "editing") {
                            void handleRestoreNote(state.editor.note.id);
                          }
                        }}
                      >
                        <RotateCcw data-icon="inline-start" />
                        Restore
                      </Button>
                      <Button
                        size="xs"
                        variant="destructive"
                        onClick={() => {
                          if (state.editor.kind === "editing") {
                            void handlePurgeNote(state.editor.note.id);
                          }
                        }}
                      >
                        Delete Forever
                      </Button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            aria-label={state.editor.note.pinned ? "Unpin note" : "Pin note"}
                            size="icon-xs"
                            variant={state.editor.note.pinned ? "secondary" : "ghost"}
                            onClick={() => {
                              if (state.editor.kind === "editing") {
                                void handleTogglePin(
                                  state.editor.note.id,
                                  state.editor.note.pinned,
                                );
                              }
                            }}
                          >
                            {state.editor.note.pinned ? (
                              <PinOff className="text-primary" />
                            ) : (
                              <Pin />
                            )}
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>
                          {state.editor.note.pinned ? "Unpin" : "Pin"}
                        </TooltipContent>
                      </Tooltip>

                      <Popover>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <PopoverTrigger asChild>
                              <Button aria-label="Manage tags" size="icon-xs" variant="ghost">
                                <Tag />
                              </Button>
                            </PopoverTrigger>
                          </TooltipTrigger>
                          <TooltipContent>Tags</TooltipContent>
                        </Tooltip>
                        <PopoverContent align="end" className="w-64 p-3">
                          <div className="flex flex-col gap-2.5">
                            <span className="text-xs font-semibold">Tags</span>
                            <div className="flex gap-1.5">
                              <Input
                                ref={tagInputRef}
                                aria-label="Add tag"
                                placeholder="Add tag…"
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" && state.editor.kind === "editing") {
                                    e.preventDefault();
                                    void handleAddTag(state.editor.note.id, e.currentTarget.value);
                                  }
                                }}
                              />
                              <Button
                                size="sm"
                                onClick={() => {
                                  if (state.editor.kind === "editing" && tagInputRef.current) {
                                    void handleAddTag(
                                      state.editor.note.id,
                                      tagInputRef.current.value,
                                    );
                                  }
                                }}
                              >
                                Add
                              </Button>
                            </div>
                            {state.editor.note.tags.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {state.editor.note.tags.map((tag) => (
                                  <Badge key={tag} variant="secondary">
                                    #{tag}
                                    <button
                                      aria-label={`Remove ${tag}`}
                                      className="ml-1 hover:text-foreground"
                                      type="button"
                                      onClick={() => {
                                        if (state.editor.kind === "editing") {
                                          void handleRemoveTag(state.editor.note.id, tag);
                                        }
                                      }}
                                    >
                                      <X className="size-3" />
                                    </button>
                                  </Badge>
                                ))}
                              </div>
                            )}
                          </div>
                        </PopoverContent>
                      </Popover>

                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            aria-label="Attach file"
                            size="icon-xs"
                            variant="ghost"
                            onClick={() => fileInputRef.current?.click()}
                          >
                            <Paperclip />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>Attach file</TooltipContent>
                      </Tooltip>
                      <input
                        ref={fileInputRef}
                        className="hidden"
                        multiple
                        type="file"
                        onChange={(e) => {
                          const files = Array.from(e.target.files ?? []);
                          if (files.length > 0) {
                            void handleAttachFiles(files);
                          }
                          e.target.value = "";
                        }}
                      />

                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button aria-label="Note actions" size="icon-xs" variant="ghost">
                            <MoreHorizontal />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuLabel>Move to Folder</DropdownMenuLabel>
                          <DropdownMenuGroup>
                            <DropdownMenuItem
                              onSelect={() => {
                                if (state.editor.kind === "editing") {
                                  void handleMoveNote(state.editor.note.id, null);
                                }
                              }}
                            >
                              <FolderInput />
                              All Notes (Unfiled)
                            </DropdownMenuItem>
                            {state.folders.map((folder) => (
                              <DropdownMenuItem
                                key={folder.path}
                                onSelect={() => {
                                  if (state.editor.kind === "editing") {
                                    void handleMoveNote(state.editor.note.id, folder.path);
                                  }
                                }}
                              >
                                <Folder />
                                {folder.path}
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuGroup>
                          <DropdownMenuSeparator />
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onSelect={() => dispatch({ type: "AUTO_SORT_CHECKED_TOGGLED" })}
                          >
                            <Check
                              className={state.autoSortChecked ? "opacity-100" : "opacity-0"}
                            />
                            Auto-Sort Checked Items
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() =>
                              dispatch({
                                type: "FIND_IN_NOTE_SET",
                                open: !state.findInNoteOpen,
                              })
                            }
                          >
                            <Search />
                            Find in Note
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => {
                              if (state.editor.kind === "editing") {
                                void handleDeleteNote(state.editor.note.id);
                              }
                            }}
                          >
                            <Trash2 />
                            Move to Trash
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  )}
                </header>

                {/* External-edit conflict banner */}
                {state.editor.externalConflict !== null && (
                  <div className="external-banner border-b border-border px-4 py-2">
                    <Alert>
                      <AlertTitle>Updated externally</AlertTitle>
                      <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                        <span>This note was modified on disk while you had unsaved edits.</span>
                        <div className="flex items-center gap-2">
                          <Button
                            size="xs"
                            variant="secondary"
                            onClick={() => dispatch({ type: "EXTERNAL_CONFLICT_RELOAD" })}
                          >
                            Reload
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => dispatch({ type: "EXTERNAL_CONFLICT_KEEP_MINE" })}
                          >
                            Keep Mine
                          </Button>
                        </div>
                      </AlertDescription>
                    </Alert>
                  </div>
                )}

                <ScrollArea className="flex-1">
                  <article className="mx-auto flex w-full max-w-[68ch] flex-col gap-3 px-6 pt-6 pb-28 sm:px-8">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {state.editor.note.tags.map((tag) => {
                        const isEditableNote =
                          state.editor.kind === "editing" && state.editor.note.trashedAt === null;
                        return (
                          <Badge key={tag} className="gap-1" variant="secondary">
                            <span>#{tag}</span>
                            {isEditableNote && (
                              <button
                                aria-label={`Remove #${tag}`}
                                className="text-muted-foreground hover:text-foreground"
                                type="button"
                                onClick={() => {
                                  if (state.editor.kind === "editing") {
                                    void handleRemoveTag(state.editor.note.id, tag);
                                  }
                                }}
                              >
                                <X className="size-3" />
                              </button>
                            )}
                          </Badge>
                        );
                      })}
                      {state.editor.note.trashedAt === null && (
                        <Popover>
                          <PopoverTrigger asChild>
                            <Button
                              className="h-6 rounded-full px-2 text-xs text-muted-foreground hover:text-foreground"
                              size="xs"
                              variant="ghost"
                            >
                              <Plus className="size-3" />
                              <span>Add Tag</span>
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent align="start" className="w-64 p-3">
                            <div className="flex flex-col gap-2.5">
                              <div className="flex gap-1.5">
                                <Input
                                  aria-label="Tag name"
                                  placeholder="Create or add tag…"
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" && state.editor.kind === "editing") {
                                      e.preventDefault();
                                      void handleAddTag(
                                        state.editor.note.id,
                                        e.currentTarget.value,
                                      );
                                      e.currentTarget.value = "";
                                    }
                                  }}
                                />
                              </div>
                              {state.tags.length > 0 && (
                                <div className="flex flex-wrap gap-1.5">
                                  {state.tags.map((t) => {
                                    const active =
                                      state.editor.kind === "editing" &&
                                      state.editor.note.tags.includes(t.name);
                                    return (
                                      <Badge
                                        key={t.name}
                                        className="cursor-pointer"
                                        variant={active ? "default" : "secondary"}
                                        onClick={() => {
                                          if (state.editor.kind !== "editing") {
                                            return;
                                          }
                                          if (active) {
                                            void handleRemoveTag(state.editor.note.id, t.name);
                                          } else {
                                            void handleAddTag(state.editor.note.id, t.name);
                                          }
                                        }}
                                      >
                                        #{t.name}
                                      </Badge>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          </PopoverContent>
                        </Popover>
                      )}
                    </div>

                    <textarea
                      ref={titleInputRef}
                      aria-label="Note title"
                      className="w-full resize-none overflow-hidden border-none bg-transparent text-[22px] font-bold leading-snug tracking-[-0.015em] text-foreground outline-none [field-sizing:content] placeholder:text-muted-foreground/50"
                      placeholder="Title"
                      readOnly={state.editor.note.trashedAt !== null}
                      rows={1}
                      value={state.editor.draftTitle}
                      onChange={(e) => dispatch({ type: "DRAFT_CHANGED", title: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          editorRef.current?.commands.focus("start");
                        }
                      }}
                    />

                    <NoteEditor
                      key={state.editor.note.id}
                      autoSortChecked={state.autoSortChecked}
                      availableNotes={state.notes}
                      availableTags={state.tags}
                      currentNoteId={state.editor.note.id}
                      dockHost={dockHostRef.current}
                      editable={state.editor.note.trashedAt === null}
                      findOpen={state.findInNoteOpen}
                      initialMarkdown={state.editor.draftBody}
                      onAttachFiles={(files) => void handleAttachFiles(files)}
                      onEditorReady={(editor) => {
                        editorRef.current = editor;
                        if (editor && focusBodyOnReadyRef.current) {
                          focusBodyOnReadyRef.current = false;
                          editor.commands.focus("start");
                        }
                      }}
                      onFindClose={() => dispatch({ type: "FIND_IN_NOTE_SET", open: false })}
                      onMarkdownChange={(body) => dispatch({ type: "DRAFT_CHANGED", body })}
                      onOpenLinkedNote={(linkedId) => void handleSelectNote(linkedId)}
                      onTagSelected={(tag) => {
                        if (state.editor.kind === "editing") {
                          void handleAddTag(state.editor.note.id, tag);
                        }
                      }}
                    />

                    {(() => {
                      if (state.editor.kind !== "editing") {
                        return null;
                      }
                      const bodyText = state.editor.draftBody;
                      const unreferenced = state.editor.attachments.filter(
                        (att) => !bodyText.includes(att.url),
                      );
                      if (unreferenced.length === 0) {
                        return null;
                      }
                      return (
                        <div className="mt-4 flex flex-col gap-2 border-t border-border pt-4">
                          <span className="text-xs font-semibold text-muted-foreground uppercase">
                            Attachments
                          </span>
                          <div className="flex flex-wrap gap-2">
                            {unreferenced.map((att) => (
                              <a
                                key={att.id}
                                className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-xs text-foreground transition-colors hover:bg-white/[0.06]"
                                href={att.url}
                                rel="noreferrer"
                                target="_blank"
                              >
                                {att.mimeType.startsWith("image/") ? (
                                  <ImageIcon className="size-3.5 text-primary" />
                                ) : (
                                  <FileIcon className="size-3.5 text-primary" />
                                )}
                                <span className="font-medium">{att.filename}</span>
                                <span className="tabular-nums text-muted-foreground">
                                  {formatBytes(att.size)}
                                </span>
                              </a>
                            ))}
                          </div>
                        </div>
                      );
                    })()}
                  </article>
                </ScrollArea>

                <div
                  ref={dockHostRef}
                  className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-3 sm:bottom-5"
                />
              </section>
            )}
          </main>
        </ResizablePanel>
      </ResizablePanelGroup>

      {/* Cmd/Ctrl+K Quick Switcher */}
      <CommandDialog
        open={state.quickSwitcherOpen}
        onOpenChange={(open) => dispatch({ type: "QUICK_SWITCHER_SET", open })}
      >
        <CommandInput placeholder="Jump to a note…" />
        <CommandList>
          <CommandEmpty>No notes found.</CommandEmpty>
          <CommandGroup heading="Notes">
            {state.notes.map((note) => (
              <CommandItem
                key={note.id}
                value={`${note.title} ${note.tags.join(" ")}`}
                onSelect={() => {
                  dispatch({ type: "QUICK_SWITCHER_SET", open: false });
                  void handleSelectNote(note.id);
                }}
              >
                <FileText />
                <span>{note.title}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </CommandDialog>

      {/* Folder Create / Rename / Delete Dialogs */}
      <Dialog
        open={
          state.folderDialog !== null &&
          (state.folderDialog.kind === "create" || state.folderDialog.kind === "rename")
        }
        onOpenChange={(open) => {
          if (!open) {
            dispatch({ type: "FOLDER_DIALOG_SET", dialog: null });
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {state.folderDialog?.kind === "rename" ? "Rename Folder" : "New Folder"}
            </DialogTitle>
          </DialogHeader>
          <Input
            ref={folderInputRef}
            autoFocus
            defaultValue={
              state.folderDialog?.kind === "rename" ? state.folderDialog.folder.name : ""
            }
            placeholder="Folder name"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleFolderDialogSubmit();
              }
            }}
          />
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => dispatch({ type: "FOLDER_DIALOG_SET", dialog: null })}
            >
              Cancel
            </Button>
            <Button onClick={() => void handleFolderDialogSubmit()}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={state.folderDialog?.kind === "delete"}
        onOpenChange={(open) => {
          if (!open) {
            dispatch({ type: "FOLDER_DIALOG_SET", dialog: null });
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Folder?</AlertDialogTitle>
            <AlertDialogDescription>
              All notes inside this folder and its subfolders will be moved to Trash.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => void handleFolderDialogSubmit()}
            >
              Delete Folder
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={state.emptyTrashDialogOpen}
        onOpenChange={(open) => dispatch({ type: "EMPTY_TRASH_DIALOG_SET", open })}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Empty Trash?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes all notes in Trash and cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void handleEmptyTrash()}>
              Empty Trash
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
