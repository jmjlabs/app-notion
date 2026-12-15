import type { BlockType, DocBlock } from "./types";

const SLASH_COMMANDS: Record<string, BlockType> = {
  "/p": "paragraph",
  "/text": "paragraph",
  "/h1": "heading1",
  "/h2": "heading2",
  "/h3": "heading3",
  "/todo": "todo",
  "/task": "todo",
  "/bullet": "bullet",
  "/list": "bullet",
  "/quote": "quote",
  "/code": "code",
  "/callout": "callout",
  "/hr": "divider",
  "/divider": "divider",
};

/**
 * Detects leading slash commands (e.g., `/h1 System Design` or `/todo Ship release`)
 * or Markdown input shortcuts (`# `, `## `, `- [ ] `, `> `, `---`) and returns
 * the transformed block type and remaining payload text.
 */
export function detectBlockTransform(
  rawText: string
): { type: BlockType; cleanText: string; checked?: boolean } | null {
  const trimmedStart = rawText.trimStart();

  // 1. Slash command prefix: `/cmd` or `/cmd remaining text`
  if (trimmedStart.startsWith("/")) {
    const spaceIdx = trimmedStart.indexOf(" ");
    const cmd = (spaceIdx === -1 ? trimmedStart : trimmedStart.slice(0, spaceIdx)).toLowerCase();
    const mapped = SLASH_COMMANDS[cmd];
    if (mapped) {
      const rest = spaceIdx === -1 ? "" : trimmedStart.slice(spaceIdx + 1);
      return {
        type: mapped,
        cleanText: mapped === "divider" ? "" : rest,
        checked: mapped === "todo" ? false : undefined,
      };
    }
  }

  // 2. Live Markdown prefix triggers
  if (rawText.startsWith("### ")) {
    return { type: "heading3", cleanText: rawText.slice(4) };
  }
  if (rawText.startsWith("## ")) {
    return { type: "heading2", cleanText: rawText.slice(3) };
  }
  if (rawText.startsWith("# ")) {
    return { type: "heading1", cleanText: rawText.slice(2) };
  }
  if (rawText.startsWith("- [ ] ") || rawText.startsWith("[ ] ")) {
    const cut = rawText.startsWith("- ") ? 6 : 4;
    return { type: "todo", cleanText: rawText.slice(cut), checked: false };
  }
  if (rawText.startsWith("- [x] ") || rawText.startsWith("- [X] ")) {
    return { type: "todo", cleanText: rawText.slice(6), checked: true };
  }
  if (rawText.startsWith("- ") || rawText.startsWith("* ")) {
    return { type: "bullet", cleanText: rawText.slice(2) };
  }
  if (rawText.startsWith("> ")) {
    return { type: "quote", cleanText: rawText.slice(2) };
  }
  if (rawText.trim() === "---") {
    return { type: "divider", cleanText: "" };
  }

  return null;
}

/**
 * Serializes a page's typed block array into clean, portable CommonMark/GFM Markdown.
 */
export function blocksToMarkdown(title: string, blocks: ReadonlyArray<DocBlock>): string {
  const lines: string[] = [`# ${title}`, ""];

  for (const b of blocks) {
    const pad = "  ".repeat(Math.max(0, b.indent));
    switch (b.type) {
      case "heading1":
        lines.push(`# ${b.text}`, "");
        break;
      case "heading2":
        lines.push(`## ${b.text}`, "");
        break;
      case "heading3":
        lines.push(`### ${b.text}`, "");
        break;
      case "todo":
        lines.push(`${pad}- [${b.checked ? "x" : " "}] ${b.text}`);
        break;
      case "bullet":
        lines.push(`${pad}- ${b.text}`);
        break;
      case "quote":
        lines.push(`> ${b.text}`, "");
        break;
      case "callout":
        lines.push(`> [!NOTE] ${b.text}`, "");
        break;
      case "code":
        lines.push(`\`\`\`${b.language ?? ""}`, b.text, "```", "");
        break;
      case "divider":
        lines.push("---", "");
        break;
      case "paragraph":
        lines.push(b.text, "");
        break;
    }
  }

  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

/**
 * Parses a Markdown document back into an ordered sequence of typed `DocBlock` nodes.
 */
export function markdownToBlocks(
  markdown: string,
  idFactory: () => string
): DocBlock[] {
  const rawLines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: DocBlock[] = [];

  let inFence = false;
  let fenceLang = "";
  let fenceLines: string[] = [];

  for (const line of rawLines) {
    if (line.startsWith("```")) {
      if (!inFence) {
        inFence = true;
        fenceLang = line.slice(3).trim();
        fenceLines = [];
      } else {
        blocks.push({
          id: idFactory(),
          type: "code",
          text: fenceLines.join("\n"),
          language: fenceLang || "plaintext",
          indent: 0,
        });
        inFence = false;
      }
      continue;
    }

    if (inFence) {
      fenceLines.push(line);
      continue;
    }

    if (line.trim() === "") continue;

    if (line.trim() === "---" || line.trim() === "***") {
      blocks.push({ id: idFactory(), type: "divider", text: "", indent: 0 });
      continue;
    }

    if (line.startsWith("> [!NOTE] ")) {
      blocks.push({ id: idFactory(), type: "callout", text: line.slice(10), indent: 0 });
      continue;
    }

    const leadingSpaces = line.length - line.trimStart().length;
    const indent = Math.min(4, Math.floor(leadingSpaces / 2));
    const trimmed = line.trimStart();

    const transformed = detectBlockTransform(trimmed);
    if (transformed) {
      blocks.push({
        id: idFactory(),
        type: transformed.type,
        text: transformed.cleanText,
        checked: transformed.checked,
        indent,
      });
    } else {
      blocks.push({
        id: idFactory(),
        type: "paragraph",
        text: trimmed,
        indent: 0,
      });
    }
  }

  if (inFence) {
    blocks.push({
      id: idFactory(),
      type: "code",
      text: fenceLines.join("\n"),
      language: fenceLang || "plaintext",
      indent: 0,
    });
  }

  return blocks;
}

const WIKILINK_REGEX = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;

/** Extracts referenced page titles from `[[Page Title]]` or `[[Page Title|Alias]]` syntax. */
export function extractWikiLinks(text: string): string[] {
  const targets: string[] = [];
  let match: RegExpExecArray | null;
  WIKILINK_REGEX.lastIndex = 0;
  while ((match = WIKILINK_REGEX.exec(text)) !== null) {
    const title = match[1]?.trim();
    if (title) targets.push(title);
  }
  return targets;
}

export function renderInlineHtml(escapedText: string): string {
  return escapedText
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(
      /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g,
      (_m, target: string, alias?: string) =>
        `<a href="#" class="wikilink" data-wikilink="${target}">${alias ?? target}</a>`
    );
}
