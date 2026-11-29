import { type NodeViewProps, NodeViewWrapper } from "@tiptap/react";
import {
  ExternalLink,
  FileArchive,
  FileCode,
  File as FileIcon,
  FileSpreadsheet,
  FileText,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";

function getFileMeta(filename: string): {
  label: string;
  kind: "doc" | "code" | "archive" | "sheet" | "file";
} {
  const dot = filename.lastIndexOf(".");
  const ext = dot >= 0 ? filename.slice(dot + 1).toLowerCase() : "";
  switch (ext) {
    case "md":
      return { label: "Markdown Document", kind: "doc" };
    case "pdf":
      return { label: "PDF Document", kind: "doc" };
    case "txt":
      return { label: "Plain Text", kind: "doc" };
    case "doc":
    case "docx":
      return { label: "Document", kind: "doc" };
    case "csv":
    case "xls":
    case "xlsx":
      return { label: "Spreadsheet", kind: "sheet" };
    case "zip":
    case "tar":
    case "gz":
    case "7z":
      return { label: "Archive", kind: "archive" };
    case "ts":
    case "tsx":
    case "js":
    case "jsx":
    case "json":
    case "py":
    case "rs":
    case "go":
    case "sh":
    case "html":
    case "css":
      return { label: `${ext.toUpperCase()} File`, kind: "code" };
    default:
      return { label: ext ? `${ext.toUpperCase()} File` : "Attachment", kind: "file" };
  }
}

function isImageFilename(filename: string): boolean {
  return /\.(png|jpe?g|gif|webp|svg|avif)$/i.test(filename);
}

export function AttachmentCardView({ node, editor, deleteNode }: NodeViewProps) {
  const filename = typeof node.attrs.filename === "string" ? node.attrs.filename : "file";
  const src = typeof node.attrs.src === "string" ? node.attrs.src : "#";

  if (isImageFilename(filename)) {
    return (
      <NodeViewWrapper className="my-3 select-none" contentEditable={false}>
        <div className="group relative inline-block max-w-full">
          <img
            alt={filename}
            className="max-w-full rounded-[10px] border border-border"
            src={src}
          />
          {editor.isEditable && (
            <Button
              aria-label={`Remove ${filename}`}
              className="hover-reveal absolute top-2 right-2 bg-black/60 text-white hover:bg-black/80"
              size="icon-xs"
              variant="ghost"
              onClick={() => deleteNode()}
            >
              <X />
            </Button>
          )}
        </div>
      </NodeViewWrapper>
    );
  }

  const { label, kind } = getFileMeta(filename);

  const IconComponent =
    kind === "doc"
      ? FileText
      : kind === "code"
        ? FileCode
        : kind === "archive"
          ? FileArchive
          : kind === "sheet"
            ? FileSpreadsheet
            : FileIcon;

  return (
    <NodeViewWrapper className="my-2.5 select-none" contentEditable={false}>
      <div className="group flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#252528] px-3.5 py-2.5 transition-colors hover:border-white/20 hover:bg-[#2A2A2E]">
        <a
          className="flex min-w-0 flex-1 items-center gap-3 no-underline"
          href={src}
          rel="noreferrer"
          target="_blank"
        >
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
            <IconComponent className="size-4" />
          </div>
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-sm font-medium text-foreground">{filename}</span>
            <span className="text-xs text-muted-foreground">{label}</span>
          </div>
        </a>

        <div className="flex shrink-0 items-center gap-1">
          <Button asChild aria-label={`Open ${filename}`} size="icon-xs" variant="ghost">
            <a href={src} rel="noreferrer" target="_blank">
              <ExternalLink />
            </a>
          </Button>
          {editor.isEditable && (
            <Button
              aria-label={`Remove ${filename}`}
              className="hover-reveal text-muted-foreground hover:text-destructive"
              size="icon-xs"
              variant="ghost"
              onClick={() => deleteNode()}
            >
              <X />
            </Button>
          )}
        </div>
      </div>
    </NodeViewWrapper>
  );
}
