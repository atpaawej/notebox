import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Editor } from "@tiptap/react";

export const collapsibleHeadingsKey = new PluginKey<Set<number>>("collapsibleHeadings");
export const findInNoteKey = new PluginKey<{ term: string; activeIndex: number }>("findInNote");

export type FindMatch = { from: number; to: number };

export function findTextMatches(
  doc: Parameters<typeof DecorationSet.create>[0],
  term: string,
): FindMatch[] {
  const clean = term.trim().toLowerCase();
  if (clean === "") {
    return [];
  }
  const matches: FindMatch[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) {
      return;
    }
    const lower = node.text.toLowerCase();
    let idx = lower.indexOf(clean);
    while (idx !== -1) {
      matches.push({ from: pos + idx, to: pos + idx + clean.length });
      idx = lower.indexOf(clean, idx + clean.length);
    }
  });
  return matches;
}

export const CollapsibleHeadingsExtension = Extension.create({
  name: "collapsibleHeadings",

  addProseMirrorPlugins() {
    return [
      new Plugin<Set<number>>({
        key: collapsibleHeadingsKey,
        state: {
          init: () => new Set<number>(),
          apply(tr, value) {
            const togglePos = tr.getMeta(collapsibleHeadingsKey) as number | undefined;
            if (typeof togglePos === "number") {
              const next = new Set(value);
              if (next.has(togglePos)) {
                next.delete(togglePos);
              } else {
                next.add(togglePos);
              }
              return next;
            }
            if (tr.docChanged && value.size > 0) {
              const mapped = new Set<number>();
              for (const pos of value) {
                const newPos = tr.mapping.map(pos, -1);
                const node = tr.doc.nodeAt(newPos);
                if (node && node.type.name === "heading") {
                  mapped.add(newPos);
                }
              }
              return mapped;
            }
            return value;
          },
        },
        props: {
          decorations(state) {
            const collapsed = collapsibleHeadingsKey.getState(state);
            if (!collapsed) {
              return DecorationSet.empty;
            }
            const decorations: Decoration[] = [];
            const doc = state.doc;

            let hideUntilLevel: number | null = null;
            doc.forEach((node, pos) => {
              if (node.type.name === "heading") {
                const level = Number(node.attrs.level ?? 1);
                if (hideUntilLevel !== null && level <= hideUntilLevel) {
                  hideUntilLevel = null;
                }
                if (hideUntilLevel !== null) {
                  decorations.push(
                    Decoration.node(pos, pos + node.nodeSize, {
                      class: "heading-collapsed-content",
                    }),
                  );
                  return;
                }
                const isCollapsed = collapsed.has(pos);
                decorations.push(
                  Decoration.widget(
                    pos + 1,
                    (view) => {
                      const btn = document.createElement("button");
                      btn.type = "button";
                      btn.className = `heading-collapse-btn${isCollapsed ? " is-collapsed" : ""}`;
                      btn.setAttribute(
                        "aria-label",
                        isCollapsed ? "Expand section" : "Collapse section",
                      );
                      btn.setAttribute("contenteditable", "false");
                      btn.textContent = isCollapsed ? "▸" : "▾";
                      btn.addEventListener("mousedown", (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        view.dispatch(view.state.tr.setMeta(collapsibleHeadingsKey, pos));
                      });
                      return btn;
                    },
                    { side: -1, ignoreSelection: true },
                  ),
                );
                if (isCollapsed) {
                  hideUntilLevel = level;
                }
              } else if (hideUntilLevel !== null) {
                decorations.push(
                  Decoration.node(pos, pos + node.nodeSize, {
                    class: "heading-collapsed-content",
                  }),
                );
              }
            });

            return DecorationSet.create(doc, decorations);
          },
        },
      }),
    ];
  },
});

export const FindInNoteExtension = Extension.create({
  name: "findInNote",

  addProseMirrorPlugins() {
    return [
      new Plugin<{ term: string; activeIndex: number }>({
        key: findInNoteKey,
        state: {
          init: () => ({ term: "", activeIndex: 0 }),
          apply(tr, value) {
            const meta = tr.getMeta(findInNoteKey) as
              | { term?: string; activeIndex?: number }
              | undefined;
            if (meta) {
              return {
                term: meta.term ?? value.term,
                activeIndex: meta.activeIndex ?? value.activeIndex,
              };
            }
            return value;
          },
        },
        props: {
          decorations(state) {
            const pluginState = findInNoteKey.getState(state);
            if (!pluginState || pluginState.term.trim() === "") {
              return DecorationSet.empty;
            }
            const matches = findTextMatches(state.doc, pluginState.term);
            if (matches.length === 0) {
              return DecorationSet.empty;
            }
            const safeIdx =
              ((pluginState.activeIndex % matches.length) + matches.length) % matches.length;
            const decorations = matches.map((m, i) =>
              Decoration.inline(m.from, m.to, {
                class: i === safeIdx ? "find-match-active" : "find-match",
              }),
            );
            return DecorationSet.create(state.doc, decorations);
          },
        },
      }),
    ];
  },
});

export const AppleShortcutsExtension = Extension.create({
  name: "appleShortcuts",

  addKeyboardShortcuts() {
    return {
      "Mod-Shift-l": () => this.editor.chain().focus().toggleTaskList().run(),
      "Mod-Shift-7": () => this.editor.chain().focus().toggleBulletList().run(),
      "Mod-Shift-8": () => this.editor.chain().focus().toggleOrderedList().run(),
      "Mod-Shift-t": () => this.editor.chain().focus().toggleHeading({ level: 1 }).run(),
      "Mod-Shift-h": () => this.editor.chain().focus().toggleHeading({ level: 2 }).run(),
      "Mod-l": () => this.editor.chain().focus().setHorizontalRule().run(),
    };
  },
});

export function sortCheckedTaskItems(editor: Editor): boolean {
  const { state, view } = editor;
  const tr = state.tr;
  let modified = false;

  state.doc.descendants((node, pos) => {
    if (node.type.name !== "taskList") {
      return true;
    }
    const children: Array<{ node: typeof node; checked: boolean }> = [];
    for (let i = 0; i < node.childCount; i += 1) {
      const child = node.child(i);
      children.push({ node: child, checked: Boolean(child.attrs.checked) });
    }
    const hasOutOfOrder = children.some((c, idx) => {
      if (!c.checked) {
        return false;
      }
      return children.slice(idx + 1).some((later) => !later.checked);
    });
    if (!hasOutOfOrder) {
      return false;
    }
    const sorted = [
      ...children.filter((c) => !c.checked).map((c) => c.node),
      ...children.filter((c) => c.checked).map((c) => c.node),
    ];
    const from = tr.mapping.map(pos + 1);
    const to = tr.mapping.map(pos + node.nodeSize - 1);
    tr.replaceWith(from, to, sorted);
    modified = true;
    return false;
  });

  if (modified) {
    view.dispatch(tr);
  }
  return modified;
}
