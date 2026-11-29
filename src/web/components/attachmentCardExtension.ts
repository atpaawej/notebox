import { mergeAttributes, Node } from "@tiptap/core";

export const AttachmentCardNode = Node.create({
  name: "attachmentCard",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      src: { default: "" },
      filename: { default: "file" },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-attachment-card]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-attachment-card": "" })];
  },

  markdownTokenName: "attachmentCard",

  markdownTokenizer: {
    name: "attachmentCard",
    level: "block",
    start(src: string) {
      return src.indexOf("[");
    },
    tokenize(src: string) {
      const match = /^\[([^\]]+)\]\((\/api\/attachments\/[^)\s]+)\)(?:\r?\n|$)/.exec(src);
      if (!match || match[1] === undefined || match[2] === undefined) {
        return undefined;
      }
      return {
        type: "attachmentCard",
        raw: match[0],
        filename: match[1],
        src: match[2],
      };
    },
  },

  parseMarkdown(token, helpers) {
    const t = token as unknown as { filename?: string; src?: string };
    return helpers.createNode("attachmentCard", {
      filename: t.filename ?? "file",
      src: t.src ?? "",
    });
  },

  renderMarkdown(node) {
    const filename = typeof node.attrs?.filename === "string" ? node.attrs.filename : "file";
    const src = typeof node.attrs?.src === "string" ? node.attrs.src : "";
    return `[${filename}](${src})`;
  },
});
