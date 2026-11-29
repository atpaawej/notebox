import {
  ExternalLink,
  FileArchive,
  FileCode,
  File as FileIcon,
  FileSpreadsheet,
  FileText,
  Paperclip,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { AttachmentWithNote } from "../../shared/schemas.js";
import type { LibraryTab } from "../state.js";

type LibraryViewProps = {
  attachments: AttachmentWithNote[];
  tab: LibraryTab;
  onTabChange: (tab: LibraryTab) => void;
  onOpenNote: (noteId: string) => void;
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getFileIcon(filename: string) {
  const dot = filename.lastIndexOf(".");
  const ext = dot >= 0 ? filename.slice(dot + 1).toLowerCase() : "";
  switch (ext) {
    case "md":
    case "pdf":
    case "txt":
    case "doc":
    case "docx":
      return FileText;
    case "csv":
    case "xls":
    case "xlsx":
      return FileSpreadsheet;
    case "zip":
    case "tar":
    case "gz":
    case "7z":
      return FileArchive;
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
      return FileCode;
    default:
      return FileIcon;
  }
}

export function LibraryView({ attachments, tab, onTabChange, onOpenNote }: LibraryViewProps) {
  const images = attachments.filter((a) => a.mimeType.startsWith("image/"));
  const files = attachments.filter((a) => !a.mimeType.startsWith("image/"));

  const visibleCount =
    tab === "images" ? images.length : tab === "files" ? files.length : attachments.length;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-background">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-border px-6">
        <div className="flex items-baseline gap-2">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">Library</h2>
          <span className="tabular-nums text-xs text-muted-foreground">{visibleCount}</span>
        </div>

        <ToggleGroup
          className="rounded-lg bg-white/[0.06] p-0.5"
          size="sm"
          type="single"
          value={tab}
          onValueChange={(val) => {
            if (val === "all" || val === "images" || val === "files") {
              onTabChange(val);
            }
          }}
        >
          <ToggleGroupItem
            className="h-7 rounded-md px-2.5 text-xs text-muted-foreground data-[state=on]:bg-white/[0.14] data-[state=on]:text-foreground"
            value="all"
          >
            All
          </ToggleGroupItem>
          <ToggleGroupItem
            className="h-7 rounded-md px-2.5 text-xs text-muted-foreground data-[state=on]:bg-white/[0.14] data-[state=on]:text-foreground"
            value="images"
          >
            Images
          </ToggleGroupItem>
          <ToggleGroupItem
            className="h-7 rounded-md px-2.5 text-xs text-muted-foreground data-[state=on]:bg-white/[0.14] data-[state=on]:text-foreground"
            value="files"
          >
            Files
          </ToggleGroupItem>
        </ToggleGroup>
      </header>

      <ScrollArea className="flex-1">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-8 px-6 py-6">
          {visibleCount === 0 ? (
            <Empty className="py-20">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Paperclip className="text-muted-foreground" />
                </EmptyMedia>
                <EmptyTitle>
                  {tab === "images"
                    ? "No images"
                    : tab === "files"
                      ? "No files"
                      : "Library is empty"}
                </EmptyTitle>
                <EmptyDescription>
                  Paste, drop, or attach images and documents in any note to browse them here.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <>
              {(tab === "all" || tab === "images") && images.length > 0 && (
                <section className="flex flex-col gap-3">
                  <div className="flex items-baseline justify-between">
                    <h3 className="text-xs font-semibold text-muted-foreground">Images</h3>
                    <span className="tabular-nums text-xs text-muted-foreground">
                      {images.length}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                    {images.map((att) => (
                      <div
                        key={att.id}
                        className="group relative aspect-[4/3] overflow-hidden rounded-xl border border-white/[0.08] bg-[#252528]"
                      >
                        <a
                          aria-label={`Open ${att.filename}`}
                          className="block size-full"
                          href={att.url}
                          rel="noreferrer"
                          target="_blank"
                        >
                          <img
                            alt={att.filename}
                            className="size-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                            src={att.url}
                          />
                        </a>
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-black/80 via-black/40 to-transparent p-2.5 opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-medium text-white">
                              {att.filename}
                            </p>
                            <button
                              className="pointer-events-auto truncate text-left text-[11px] text-white/75 hover:text-white hover:underline"
                              type="button"
                              onClick={() => onOpenNote(att.noteId)}
                            >
                              {att.noteTitle}
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {(tab === "all" || tab === "files") && files.length > 0 && (
                <section className="flex flex-col gap-3">
                  <div className="flex items-baseline justify-between">
                    <h3 className="text-xs font-semibold text-muted-foreground">Documents</h3>
                    <span className="tabular-nums text-xs text-muted-foreground">
                      {files.length}
                    </span>
                  </div>
                  <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card/60">
                    {files.map((att) => {
                      const IconComponent = getFileIcon(att.filename);
                      return (
                        <div
                          key={att.id}
                          className="group flex items-center justify-between gap-4 px-4 py-3 transition-colors hover:bg-white/[0.04]"
                        >
                          <a
                            className="flex min-w-0 flex-1 items-center gap-3 no-underline"
                            href={att.url}
                            rel="noreferrer"
                            target="_blank"
                          >
                            <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-white/[0.07] text-muted-foreground group-hover:text-primary">
                              <IconComponent className="size-4" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-medium text-foreground">
                                {att.filename}
                              </p>
                            </div>
                          </a>

                          <div className="flex shrink-0 items-center gap-4">
                            <button
                              className="hidden max-w-44 truncate text-xs text-muted-foreground hover:text-primary hover:underline sm:inline"
                              type="button"
                              onClick={() => onOpenNote(att.noteId)}
                            >
                              {att.noteTitle}
                            </button>
                            <span className="tabular-nums w-14 text-right text-xs text-muted-foreground">
                              {formatBytes(att.size)}
                            </span>
                            <Button
                              asChild
                              aria-label={`Open ${att.filename}`}
                              className="hover-reveal text-muted-foreground hover:text-foreground"
                              size="icon-xs"
                              variant="ghost"
                            >
                              <a href={att.url} rel="noreferrer" target="_blank">
                                <ExternalLink />
                              </a>
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
