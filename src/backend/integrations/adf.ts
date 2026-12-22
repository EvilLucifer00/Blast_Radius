export interface AdfNode {
  type?: string;
  text?: string;
  content?: AdfNode[];
  attrs?: Record<string, unknown>;
}

/** Extract plain text from an Atlassian Document Format (ADF) node tree. */
export function adfToText(node: unknown): string {
  if (typeof node === "string") return node;
  if (node === null || typeof node !== "object") return "";

  const adf = node as AdfNode;
  if (adf.type === "text" && typeof adf.text === "string") {
    return adf.text;
  }
  if (adf.type === "hardBreak") {
    return "\n";
  }

  const children = Array.isArray(adf.content) ? adf.content : [];
  if (children.length === 0) return "";

  const isBlock =
    adf.type === "paragraph" ||
    adf.type === "heading" ||
    adf.type === "listItem" ||
    adf.type === "codeBlock" ||
    adf.type === "blockquote";

  const parts = children.map((child) => adfToText(child)).filter((s) => s.length > 0);
  const joined = parts.join("");
  return isBlock ? `${joined}\n` : joined;
}

/** Convert plain text lines into a valid minimal ADF document. */
export function textToAdf(text: string): {
  type: "doc";
  version: 1;
  content: { type: "paragraph"; content: { type: "text"; text: string }[] }[];
} {
  const lines = text.split(/\r?\n/);
  const content = lines.map((line) => ({
    type: "paragraph" as const,
    content: line.length > 0 ? [{ type: "text" as const, text: line }] : [],
  }));
  return {
    type: "doc",
    version: 1,
    content: content.length > 0 ? content : [{ type: "paragraph", content: [] }],
  };
}

/** Collect raw text strings from all `codeBlock` nodes in an ADF document tree. */
export function extractAdfCodeBlocks(node: unknown): string[] {
  const blocks: string[] = [];

  function walk(current: unknown): void {
    if (current === null || typeof current !== "object") return;
    const adf = current as AdfNode;
    if (adf.type === "codeBlock") {
      const text = (Array.isArray(adf.content) ? adf.content : [])
        .map((c) => (typeof c.text === "string" ? c.text : ""))
        .join("");
      blocks.push(text);
      return;
    }
    if (Array.isArray(adf.content)) {
      for (const child of adf.content) {
        walk(child);
      }
    }
  }

  walk(node);
  return blocks;
}
