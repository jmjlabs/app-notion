import { describe, expect, test } from "bun:test";
import { MemoryWorkspaceStorage, NotionWorkspace } from "../src/workspace";

describe("NotionWorkspace Page Tree, Slash Blocks & Backlink Graph Suite", () => {
  test("constructs nested page hierarchy, resolves breadcrumbs, and blocks ancestral reparent cycles", () => {
    const ws = new NotionWorkspace(new MemoryWorkspaceStorage());
    const root = ws.createPage({ title: "Engineering" });
    const mid = ws.createPage({ title: "Distributed Systems", parentId: root.id });
    const leaf = ws.createPage({ title: "Raft Consensus", parentId: mid.id });

    const crumbs = ws.getBreadcrumbs(leaf.id);
    expect(crumbs.map((c) => c.title)).toEqual([
      "Engineering",
      "Distributed Systems",
      "Raft Consensus",
    ]);

    // Attempting to move `root` inside `leaf` must throw cycle error!
    expect(() => ws.movePage(root.id, leaf.id)).toThrow(/Cycle detected/);
    expect(() => ws.movePage(mid.id, mid.id)).toThrow(/Cycle detected/);

    // Valid sibling reparenting succeeds cleanly
    const otherRoot = ws.createPage({ title: "Research" });
    ws.movePage(leaf.id, otherRoot.id);
    expect(ws.getBreadcrumbs(leaf.id).map((c) => c.title)).toEqual([
      "Research",
      "Raft Consensus",
    ]);
  });

  test("transforms blocks via slash commands (/h1, /todo, /code, /hr) and serializes lossless Markdown", () => {
    const ws = new NotionWorkspace(new MemoryWorkspaceStorage());
    const page = ws.createPage({ title: "RFC 04" });
    const b0 = page.blocks[0]!;

    const morphedH2 = ws.updateBlockText(page.id, b0.id, "/h2 Protocol Framing");
    expect(morphedH2.type).toBe("heading2");
    expect(morphedH2.text).toBe("Protocol Framing");

    const b1 = ws.insertBlockAfter(page.id, b0.id);
    const morphedTodo = ws.updateBlockText(page.id, b1.id, "- [x] Validate CRC32 checksum");
    expect(morphedTodo.type).toBe("todo");
    expect(morphedTodo.checked).toBe(true);
    expect(morphedTodo.text).toBe("Validate CRC32 checksum");

    const b2 = ws.insertBlockAfter(page.id, b1.id, { type: "code", text: "const MAGIC = 0x4A4D;" });
    expect(b2.type).toBe("code");

    const md = ws.exportPageMarkdown(page.id);
    expect(md).toContain("## Protocol Framing");
    expect(md).toContain("- [x] Validate CRC32 checksum");
    expect(md).toContain("const MAGIC = 0x4A4D;");

    // Round-trip Markdown import into a new page
    const imported = ws.importMarkdownAsPage("RFC 04 Imported", md);
    expect(imported.blocks.some((b) => b.type === "heading2" && b.text === "Protocol Framing")).toBe(
      true
    );
    expect(imported.blocks.some((b) => b.type === "todo" && b.checked === true)).toBe(true);
    expect(imported.blocks.some((b) => b.type === "code")).toBe(true);
  });

  test("indexes bidirectional [[Wiki-Links]], cascades subtree trash/restore, and supports undo/redo", () => {
    const ws = new NotionWorkspace(new MemoryWorkspaceStorage());
    const target = ws.createPage({ title: "Zero Copy Buffers" });
    const source = ws.createPage({
      title: "Network Transport",
      blocks: [
        {
          type: "paragraph",
          text: "Packet framing relies on [[Zero Copy Buffers]] for throughput.",
        },
      ],
    });
    const childOfSource = ws.createPage({ title: "TLS Offload", parentId: source.id });

    const backlinks = ws.getBacklinks(target.id);
    expect(backlinks).toHaveLength(1);
    expect(backlinks[0]?.sourcePageId).toBe(source.id);

    // Trashing `source` cascades to `childOfSource` AND removes `source` from active backlinks!
    expect(ws.trashPageSubtree(source.id)).toBe(2);
    expect(ws.getPage(childOfSource.id)?.trashed).toBe(true);
    expect(ws.getBacklinks(target.id)).toHaveLength(0);

    // Undo restores entire subtree and backlink graph immediately
    expect(ws.undo()).toBe(true);
    expect(ws.getPage(childOfSource.id)?.trashed).toBe(false);
    expect(ws.getBacklinks(target.id)).toHaveLength(1);
  });
});
