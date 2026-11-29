import type { Editor } from "@tiptap/react";
import { EditorContent, ReactNodeViewRenderer, useEditor, useEditorState } from "@tiptap/react";
import {
  Bold,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Code,
  FileText,
  Hash,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  Plus,
  Quote,
  Strikethrough,
  Table as TableIcon,
  Type,
  Underline as UnderlineIcon,
  X,
} from "lucide-react";
import { useEffect, useReducer, useRef } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Toggle } from "@/components/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { NoteSummary, TagSummary } from "../../shared/schemas.js";
import { AttachmentCardView } from "./AttachmentCardView.js";
import { AttachmentCardNode } from "./attachmentCardExtension.js";
import { detectCursorTrigger, NOTE_LINK_PREFIX, parseNoteLinkHref } from "./cursorTrigger.js";
import { createNoteEditorExtensions } from "./editorExtensions.js";
import { findInNoteKey, findTextMatches, sortCheckedTaskItems } from "./editorPlugins.js";

type FindState = { term: string; activeIndex: number };
type FindAction =
  | { type: "SET_TERM"; term: string }
  | { type: "STEP"; delta: number; total: number }
  | { type: "RESET" };

function findReducer(state: FindState, action: FindAction): FindState {
  switch (action.type) {
    case "SET_TERM":
      return { term: action.term, activeIndex: 0 };
    case "STEP": {
      if (action.total <= 0) {
        return state;
      }
      return {
        ...state,
        activeIndex: (state.activeIndex + action.delta + action.total) % action.total,
      };
    }
    case "RESET":
      return { term: "", activeIndex: 0 };
  }
}

type SuggestionItem =
  | { kind: "tag"; name: string; isNew?: boolean }
  | { kind: "noteLink"; noteId: string; title: string };

type SuggestionState =
  | { open: false }
  | {
      open: true;
      kind: "tag" | "noteLink";
      query: string;
      range: { from: number; to: number };
      coords: { top: number; left: number };
      selectedIndex: number;
    };

type SuggestionAction =
  | { type: "CLOSE" }
  | {
      type: "SET";
      kind: "tag" | "noteLink";
      query: string;
      range: { from: number; to: number };
      coords: { top: number; left: number };
    }
  | { type: "MOVE"; delta: number; count: number };

function suggestionReducer(state: SuggestionState, action: SuggestionAction): SuggestionState {
  switch (action.type) {
    case "CLOSE":
      return state.open ? { open: false } : state;
    case "SET":
      return {
        open: true,
        kind: action.kind,
        query: action.query,
        range: action.range,
        coords: action.coords,
        selectedIndex:
          state.open && state.kind === action.kind && state.query === action.query
            ? state.selectedIndex
            : 0,
      };
    case "MOVE": {
      if (!state.open || action.count <= 0) {
        return state;
      }
      const next = (state.selectedIndex + action.delta + action.count) % action.count;
      return { ...state, selectedIndex: next };
    }
  }
}

type NoteEditorProps = {
  initialMarkdown: string;
  editable: boolean;
  autoSortChecked?: boolean;
  findOpen?: boolean;
  dockHost?: HTMLDivElement | null;
  availableTags?: TagSummary[];
  availableNotes?: NoteSummary[];
  currentNoteId?: string;
  onMarkdownChange?: (markdown: string) => void;
  onEditorReady?: (editor: Editor | null) => void;
  onAttachFiles?: (files: File[]) => void;
  onTagSelected?: (tag: string) => void;
  onOpenLinkedNote?: (noteId: string) => void;
  onFindClose?: () => void;
};

export function NoteEditor({
  initialMarkdown,
  editable,
  autoSortChecked = true,
  findOpen = false,
  dockHost,
  availableTags = [],
  availableNotes = [],
  currentNoteId,
  onMarkdownChange,
  onEditorReady,
  onAttachFiles,
  onTagSelected,
  onOpenLinkedNote,
  onFindClose,
}: NoteEditorProps) {
  const linkInputRef = useRef<HTMLInputElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const onAttachRef = useRef(onAttachFiles);
  onAttachRef.current = onAttachFiles;
  const onTagSelectedRef = useRef(onTagSelected);
  onTagSelectedRef.current = onTagSelected;
  const onOpenLinkedNoteRef = useRef(onOpenLinkedNote);
  onOpenLinkedNoteRef.current = onOpenLinkedNote;
  const autoSortRef = useRef(autoSortChecked);
  autoSortRef.current = autoSortChecked;

  const [findState, dispatchFind] = useReducer(findReducer, { term: "", activeIndex: 0 });

  const [suggestion, dispatchSuggestion] = useReducer(suggestionReducer, { open: false });
  const suggestionRef = useRef<SuggestionState>(suggestion);
  suggestionRef.current = suggestion;

  const items: SuggestionItem[] = (() => {
    if (!suggestion.open) {
      return [];
    }
    const q = suggestion.query.trim().toLowerCase();
    if (suggestion.kind === "tag") {
      const matched = availableTags
        .filter((t) => t.name.toLowerCase().includes(q))
        .slice(0, 8)
        .map((t): SuggestionItem => ({ kind: "tag", name: t.name }));
      if (q !== "" && !availableTags.some((t) => t.name.toLowerCase() === q)) {
        matched.push({ kind: "tag", name: suggestion.query.trim(), isNew: true });
      }
      return matched;
    }
    return availableNotes
      .filter((n) => n.id !== currentNoteId && n.title.toLowerCase().includes(q))
      .slice(0, 8)
      .map((n): SuggestionItem => ({ kind: "noteLink", noteId: n.id, title: n.title }));
  })();

  const itemsRef = useRef<SuggestionItem[]>(items);
  itemsRef.current = items;

  const applySuggestionRef = useRef<(item: SuggestionItem) => void>(() => {});

  const syncCursorTrigger = (currentEditor: Editor) => {
    if (!currentEditor.isEditable) {
      dispatchSuggestion({ type: "CLOSE" });
      return;
    }
    const { from, empty } = currentEditor.state.selection;
    if (!empty) {
      dispatchSuggestion({ type: "CLOSE" });
      return;
    }
    const $from = currentEditor.state.selection.$from;
    const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
    const trigger = detectCursorTrigger(textBefore);
    if (!trigger) {
      dispatchSuggestion({ type: "CLOSE" });
      return;
    }
    const coords = currentEditor.view.coordsAtPos(from);
    dispatchSuggestion({
      type: "SET",
      kind: trigger.kind,
      query: trigger.query,
      range: { from: from - trigger.matchLength, to: from },
      coords: { top: coords.bottom, left: coords.left },
    });
  };

  const editor = useEditor({
    extensions: createNoteEditorExtensions(
      AttachmentCardNode.extend({
        addNodeView() {
          return ReactNodeViewRenderer(AttachmentCardView);
        },
      }),
    ),
    content: initialMarkdown,
    contentType: "markdown",
    editable,
    editorProps: {
      handleKeyDown: (_view, event) => {
        const current = suggestionRef.current;
        const currentItems = itemsRef.current;
        if (!current.open || currentItems.length === 0) {
          if (current.open && event.key === "Escape") {
            dispatchSuggestion({ type: "CLOSE" });
            return true;
          }
          return false;
        }
        if (event.key === "ArrowDown") {
          event.preventDefault();
          dispatchSuggestion({ type: "MOVE", delta: 1, count: currentItems.length });
          return true;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          dispatchSuggestion({ type: "MOVE", delta: -1, count: currentItems.length });
          return true;
        }
        if (event.key === "Enter" || event.key === "Tab") {
          const chosen = currentItems[current.selectedIndex] ?? currentItems[0];
          if (chosen) {
            event.preventDefault();
            applySuggestionRef.current(chosen);
            return true;
          }
        }
        if (event.key === "Escape") {
          event.preventDefault();
          dispatchSuggestion({ type: "CLOSE" });
          return true;
        }
        return false;
      },
      handleClick: (_view, _pos, event) => {
        const target = event.target instanceof HTMLElement ? event.target.closest("a") : null;
        const href = target?.getAttribute("href");
        if (href) {
          const linkedNoteId = parseNoteLinkHref(href);
          if (linkedNoteId && onOpenLinkedNoteRef.current) {
            event.preventDefault();
            onOpenLinkedNoteRef.current(linkedNoteId);
            return true;
          }
        }
        return false;
      },
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []);
        if (files.length > 0 && onAttachRef.current) {
          onAttachRef.current(files);
          return true;
        }
        return false;
      },
      handleDrop: (_view, event) => {
        const files = Array.from(event.dataTransfer?.files ?? []);
        if (files.length > 0 && onAttachRef.current) {
          event.preventDefault();
          onAttachRef.current(files);
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: currentEditor, transaction }) => {
      syncCursorTrigger(currentEditor);
      if (autoSortRef.current && transaction.steps.length > 0) {
        const hadCheckboxClick = transaction.steps.some((step) => {
          const json = step.toJSON() as { stepType?: string; attr?: string };
          return json.stepType === "attr" && json.attr === "checked";
        });
        if (hadCheckboxClick) {
          queueMicrotask(() => {
            sortCheckedTaskItems(currentEditor);
          });
        }
      }
      if (onMarkdownChange) {
        onMarkdownChange(currentEditor.getMarkdown());
      }
    },
    onSelectionUpdate: ({ editor: currentEditor }) => {
      syncCursorTrigger(currentEditor);
    },
  });

  applySuggestionRef.current = (item: SuggestionItem) => {
    if (!editor || !suggestion.open) {
      return;
    }
    const { from, to } = suggestion.range;
    if (item.kind === "tag") {
      editor.chain().focus().insertContentAt({ from, to }, `#${item.name} `).run();
      onTagSelectedRef.current?.(item.name);
    } else {
      editor
        .chain()
        .focus()
        .insertContentAt({ from, to }, [
          {
            type: "text",
            text: item.title,
            marks: [{ type: "link", attrs: { href: `${NOTE_LINK_PREFIX}${item.noteId}` } }],
          },
          { type: "text", text: " " },
        ])
        .run();
    }
    dispatchSuggestion({ type: "CLOSE" });
  };

  const activeState = useEditorState({
    editor,
    selector: (ctx) => {
      const e = ctx.editor;
      if (!e) {
        return {
          headingLevel: 0,
          bold: false,
          italic: false,
          underline: false,
          strike: false,
          taskList: false,
          bulletList: false,
          orderedList: false,
          blockquote: false,
          codeBlock: false,
          link: false,
        };
      }
      return {
        headingLevel: e.isActive("heading", { level: 1 })
          ? 1
          : e.isActive("heading", { level: 2 })
            ? 2
            : e.isActive("heading", { level: 3 })
              ? 3
              : 0,
        bold: e.isActive("bold"),
        italic: e.isActive("italic"),
        underline: e.isActive("underline"),
        strike: e.isActive("strike"),
        taskList: e.isActive("taskList"),
        bulletList: e.isActive("bulletList"),
        orderedList: e.isActive("orderedList"),
        blockquote: e.isActive("blockquote"),
        codeBlock: e.isActive("codeBlock"),
        link: e.isActive("link"),
      };
    },
  });

  useEffect(() => {
    if (onEditorReady) {
      onEditorReady(editor);
      return () => onEditorReady(null);
    }
    return undefined;
  }, [editor, onEditorReady]);

  useEffect(() => {
    if (!editor) {
      return;
    }
    editor.setEditable(editable);
  }, [editor, editable]);

  useEffect(() => {
    if (!editor) {
      return;
    }
    if (editor.getMarkdown() !== initialMarkdown) {
      editor.commands.setContent(initialMarkdown, { contentType: "markdown" });
    }
  }, [editor, initialMarkdown]);

  useEffect(() => {
    if (findOpen) {
      requestAnimationFrame(() => findInputRef.current?.focus());
    } else {
      dispatchFind({ type: "RESET" });
    }
  }, [findOpen]);

  const findMatches = editor && findOpen ? findTextMatches(editor.state.doc, findState.term) : [];

  useEffect(() => {
    if (!editor) {
      return;
    }
    const term = findOpen ? findState.term : "";
    const tr = editor.state.tr.setMeta(findInNoteKey, {
      term,
      activeIndex: findState.activeIndex,
    });
    editor.view.dispatch(tr);
  }, [editor, findOpen, findState.term, findState.activeIndex]);

  function applyLink() {
    if (!editor) {
      return;
    }
    const url = linkInputRef.current?.value.trim() ?? "";
    if (url === "") {
      editor.chain().focus().unsetLink().run();
      return;
    }
    editor.chain().focus().extendMarkRange("link").setLink({ href: url }).run();
  }

  const dockElement =
    editable && editor ? (
      <div
        aria-label="Formatting dock"
        className="pointer-events-auto flex max-w-full items-center gap-0.5 overflow-x-auto rounded-2xl border border-white/10 bg-[#2C2C2E]/88 px-1.5 py-1 shadow-[0_8px_30px_rgba(0,0,0,0.45)] backdrop-blur-xl sm:px-2 sm:py-1.5"
        role="toolbar"
      >
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button
                  aria-label="Text style"
                  className={
                    activeState?.headingLevel
                      ? "bg-primary/20 text-primary hover:bg-primary/25 hover:text-primary"
                      : "text-muted-foreground hover:text-foreground"
                  }
                  size="xs"
                  variant="ghost"
                >
                  <Type data-icon="inline-start" />
                  <span className="text-xs">
                    {activeState?.headingLevel ? `H${activeState.headingLevel}` : "Aa"}
                  </span>
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>Text style</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="start">
            <DropdownMenuGroup>
              <DropdownMenuItem onSelect={() => editor.chain().focus().setParagraph().run()}>
                <Type />
                Body
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
              >
                <Heading1 />
                Title
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
              >
                <Heading2 />
                Heading
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
              >
                <Heading3 />
                Subheading
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        <Separator className="mx-1 h-4" orientation="vertical" />

        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle
              aria-label="Bold"
              pressed={activeState?.bold ?? false}
              size="sm"
              onPressedChange={() => editor.chain().focus().toggleBold().run()}
            >
              <Bold />
            </Toggle>
          </TooltipTrigger>
          <TooltipContent>Bold</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle
              aria-label="Italic"
              pressed={activeState?.italic ?? false}
              size="sm"
              onPressedChange={() => editor.chain().focus().toggleItalic().run()}
            >
              <Italic />
            </Toggle>
          </TooltipTrigger>
          <TooltipContent>Italic</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle
              aria-label="Underline"
              pressed={activeState?.underline ?? false}
              size="sm"
              onPressedChange={() => editor.chain().focus().toggleUnderline().run()}
            >
              <UnderlineIcon />
            </Toggle>
          </TooltipTrigger>
          <TooltipContent>Underline</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle
              aria-label="Strikethrough"
              pressed={activeState?.strike ?? false}
              size="sm"
              onPressedChange={() => editor.chain().focus().toggleStrike().run()}
            >
              <Strikethrough />
            </Toggle>
          </TooltipTrigger>
          <TooltipContent>Strikethrough</TooltipContent>
        </Tooltip>

        <Separator className="mx-1 h-4" orientation="vertical" />

        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle
              aria-label="Checklist"
              pressed={activeState?.taskList ?? false}
              size="sm"
              onPressedChange={() => editor.chain().focus().toggleTaskList().run()}
            >
              <CheckSquare />
            </Toggle>
          </TooltipTrigger>
          <TooltipContent>Checklist</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle
              aria-label="Bulleted list"
              pressed={activeState?.bulletList ?? false}
              size="sm"
              onPressedChange={() => editor.chain().focus().toggleBulletList().run()}
            >
              <List />
            </Toggle>
          </TooltipTrigger>
          <TooltipContent>Bulleted list</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle
              aria-label="Numbered list"
              pressed={activeState?.orderedList ?? false}
              size="sm"
              onPressedChange={() => editor.chain().focus().toggleOrderedList().run()}
            >
              <ListOrdered />
            </Toggle>
          </TooltipTrigger>
          <TooltipContent>Numbered list</TooltipContent>
        </Tooltip>

        <Separator className="mx-1 h-4" orientation="vertical" />

        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle
              aria-label="Blockquote"
              pressed={activeState?.blockquote ?? false}
              size="sm"
              onPressedChange={() => editor.chain().focus().toggleBlockquote().run()}
            >
              <Quote />
            </Toggle>
          </TooltipTrigger>
          <TooltipContent>Blockquote</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle
              aria-label="Code block"
              pressed={activeState?.codeBlock ?? false}
              size="sm"
              onPressedChange={() => editor.chain().focus().toggleCodeBlock().run()}
            >
              <Code />
            </Toggle>
          </TooltipTrigger>
          <TooltipContent>Code block</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label="Insert table"
              className="text-muted-foreground hover:text-foreground"
              size="icon-xs"
              variant="ghost"
              onClick={() =>
                editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
              }
            >
              <TableIcon />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Insert table</TooltipContent>
        </Tooltip>

        <Popover>
          <Tooltip>
            <TooltipTrigger asChild>
              <PopoverTrigger asChild>
                <Toggle aria-label="Link" pressed={activeState?.link ?? false} size="sm">
                  <Link2 />
                </Toggle>
              </PopoverTrigger>
            </TooltipTrigger>
            <TooltipContent>Add link</TooltipContent>
          </Tooltip>
          <PopoverContent align="start" className="w-72 p-2.5">
            <div className="flex items-center gap-2">
              <Input
                ref={linkInputRef}
                aria-label="Link URL"
                defaultValue={String(editor.getAttributes("link").href ?? "")}
                placeholder="https://example.com"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    applyLink();
                  }
                }}
              />
              <Button size="sm" onClick={applyLink}>
                Apply
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      </div>
    ) : null;

  return (
    <div className="relative flex w-full flex-col">
      {findOpen && (
        <div className="sticky top-2 z-20 mb-3 flex items-center gap-1.5 self-end rounded-xl border border-border bg-popover/95 px-2.5 py-1.5 shadow-lg backdrop-blur-xl">
          <Input
            ref={findInputRef}
            aria-label="Find in note"
            className="h-7 w-44 border-none bg-transparent px-1 text-xs shadow-none focus-visible:ring-0"
            placeholder="Find in note…"
            value={findState.term}
            onChange={(e) => dispatchFind({ type: "SET_TERM", term: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                dispatchFind({
                  type: "STEP",
                  delta: e.shiftKey ? -1 : 1,
                  total: findMatches.length,
                });
              } else if (e.key === "Escape") {
                e.preventDefault();
                onFindClose?.();
              }
            }}
          />
          {findState.term !== "" && (
            <span className="tabular-nums px-1 text-[11px] text-muted-foreground">
              {findMatches.length === 0
                ? "0"
                : `${(findState.activeIndex % findMatches.length) + 1}/${findMatches.length}`}
            </span>
          )}
          <Button
            aria-label="Previous match"
            disabled={findMatches.length === 0}
            size="icon-xs"
            variant="ghost"
            onClick={() => dispatchFind({ type: "STEP", delta: -1, total: findMatches.length })}
          >
            <ChevronUp />
          </Button>
          <Button
            aria-label="Next match"
            disabled={findMatches.length === 0}
            size="icon-xs"
            variant="ghost"
            onClick={() => dispatchFind({ type: "STEP", delta: 1, total: findMatches.length })}
          >
            <ChevronDown />
          </Button>
          <Button aria-label="Close find" size="icon-xs" variant="ghost" onClick={onFindClose}>
            <X />
          </Button>
        </div>
      )}
      <EditorContent editor={editor} />
      {suggestion.open &&
        items.length > 0 &&
        createPortal(
          <div
            aria-label={suggestion.kind === "tag" ? "Tag suggestions" : "Link to note"}
            className="fixed z-50 w-60 max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-popover p-1 shadow-xl backdrop-blur-xl"
            role="listbox"
            style={{
              top: `${Math.min(suggestion.coords.top + 6, window.innerHeight - 240)}px`,
              left: `${Math.min(suggestion.coords.left, window.innerWidth - 256)}px`,
            }}
          >
            <div className="flex flex-col gap-0.5">
              {items.map((item, idx) => {
                const isHighlighted = idx === suggestion.selectedIndex;
                return (
                  <button
                    key={
                      item.kind === "tag"
                        ? `tag-${item.name}-${item.isNew ? "new" : "existing"}`
                        : `note-${item.noteId}`
                    }
                    aria-selected={isHighlighted}
                    className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                      isHighlighted
                        ? "bg-primary/20 text-foreground"
                        : "text-foreground hover:bg-white/[0.06]"
                    }`}
                    role="option"
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      applySuggestionRef.current(item);
                    }}
                  >
                    {item.kind === "tag" ? (
                      <>
                        {item.isNew ? (
                          <Plus className="size-3.5 shrink-0 text-primary" />
                        ) : (
                          <Hash className="size-3.5 shrink-0 text-primary" />
                        )}
                        <span className="truncate">
                          {item.isNew ? `Create #${item.name}` : `#${item.name}`}
                        </span>
                      </>
                    ) : (
                      <>
                        <FileText className="size-3.5 shrink-0 text-primary" />
                        <span className="truncate">{item.title}</span>
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body,
        )}
      {dockElement && (dockHost ? createPortal(dockElement, dockHost) : dockElement)}
    </div>
  );
}
