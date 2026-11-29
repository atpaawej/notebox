import Image from "@tiptap/extension-image";
import Link from "@tiptap/extension-link";
import Placeholder from "@tiptap/extension-placeholder";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import Underline from "@tiptap/extension-underline";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { AttachmentCardNode } from "./attachmentCardExtension.js";
import {
  AppleShortcutsExtension,
  CollapsibleHeadingsExtension,
  FindInNoteExtension,
} from "./editorPlugins.js";

export function createNoteEditorExtensions(attachmentExtension = AttachmentCardNode) {
  return [
    StarterKit.configure({
      link: false,
      underline: false,
    }),
    Underline,
    Link.configure({
      openOnClick: false,
      autolink: true,
    }),
    TaskList,
    TaskItem.configure({
      nested: true,
    }),
    Table.configure({
      resizable: false,
    }),
    TableRow,
    TableHeader,
    TableCell,
    Image,
    attachmentExtension,
    Placeholder.configure({
      placeholder: "Start writing…",
    }),
    CollapsibleHeadingsExtension,
    FindInNoteExtension,
    AppleShortcutsExtension,
    Markdown,
  ];
}
