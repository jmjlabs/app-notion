import { blocksToMarkdown, detectBlockTransform, extractWikiLinks, markdownToBlocks } from "./markdown";
import type {
  BacklinkRef,
  BlockType,
  DocBlock,
  PageTreeNode,
  SearchHit,
  WorkspacePage,
  WorkspaceStorage,
} from "./types";

export class MemoryWorkspaceStorage implements WorkspaceStorage {
  private pages: WorkspacePage[] = [];

  public load(): WorkspacePage[] {
    return structuredClone(this.pages);
  }

  public save(pages: WorkspacePage[]): void {
    this.pages = structuredClone(pages);
  }
}

export class LocalWorkspaceStorage implements WorkspaceStorage {
  private readonly key: string;

  constructor(key = "jmjlabs.app-notion.workspace.v1") {
    this.key = key;
  }

  public load(): WorkspacePage[] {
    try {
      if (typeof localStorage === "undefined") return [];
      const raw = localStorage.getItem(this.key);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? (parsed as WorkspacePage[]) : [];
    } catch {
      return [];
    }
  }

  public save(pages: WorkspacePage[]): void {
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(this.key, JSON.stringify(pages));
      }
    } catch {
      // Ignore sandbox quota errors
    }
  }
}

export class NotionWorkspace {
  private readonly storage: WorkspaceStorage;
  private pages: WorkspacePage[] = [];
  private undoStack: WorkspacePage[][] = [];
  private redoStack: WorkspacePage[][] = [];
  private seq = 1;

  constructor(storage: WorkspaceStorage = new MemoryWorkspaceStorage()) {
    this.storage = storage;
    this.pages = this.storage.load();
  }

  private genId(prefix: string): string {
    return `${prefix}_${Date.now().toString(36)}_${(this.seq++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  }

  private snapshot(): void {
    this.undoStack.push(structuredClone(this.pages));
    if (this.undoStack.length > 30) this.undoStack.shift();
    this.redoStack = [];
  }

  private commit(): void {
    this.storage.save(this.pages);
  }

  public createPage(
    input: {
      title?: string;
      parentId?: string | null;
      icon?: string;
      blocks?: Array<Partial<DocBlock> & { type: BlockType; text: string }>;
    } = {},
    nowMs = Date.now()
  ): WorkspacePage {
    const parentId = input.parentId ?? null;
    if (parentId !== null) {
      const parent = this.pages.find((p) => p.id === parentId && !p.trashed);
      if (!parent) throw new Error(`Parent page '${parentId}' does not exist`);
    }

    this.snapshot();
    const blocks: DocBlock[] =
      input.blocks && input.blocks.length > 0
        ? input.blocks.map((b) => ({
            id: b.id ?? this.genId("blk"),
            type: b.type,
            text: b.text,
            checked: b.checked,
            language: b.language,
            indent: b.indent ?? 0,
          }))
        : [{ id: this.genId("blk"), type: "paragraph", text: "", indent: 0 }];

    const page: WorkspacePage = {
      id: this.genId("page"),
      parentId,
      title: (input.title ?? "Untitled").trim() || "Untitled",
      icon: input.icon ?? "▪",
      blocks,
      favorite: false,
      trashed: false,
      createdAt: nowMs,
      updatedAt: nowMs,
    };

    this.pages.push(page);
    this.commit();
    return structuredClone(page);
  }

  public renamePage(pageId: string, newTitle: string, nowMs = Date.now()): WorkspacePage {
    const page = this.requirePage(pageId);
    this.snapshot();
    page.title = newTitle.trim() || "Untitled";
    page.updatedAt = nowMs;
    this.commit();
    return structuredClone(page);
  }

  public toggleFavorite(pageId: string, nowMs = Date.now()): WorkspacePage {
    const page = this.requirePage(pageId);
    this.snapshot();
    page.favorite = !page.favorite;
    page.updatedAt = nowMs;
    this.commit();
    return structuredClone(page);
  }

  /**
   * Moves `pageId` under `newParentId` while strictly rejecting ancestral cycles
   * (e.g., reparenting a root page under its own child or grandchild).
   */
  public movePage(pageId: string, newParentId: string | null, nowMs = Date.now()): WorkspacePage {
    const page = this.requirePage(pageId);
    if (newParentId === pageId) {
      throw new Error("Cycle detected: cannot parent a page to itself");
    }

    if (newParentId !== null) {
      let cursor: WorkspacePage | undefined = this.requirePage(newParentId);
      while (cursor) {
        if (cursor.id === pageId) {
          throw new Error("Cycle detected: cannot move a page inside its own descendant");
        }
        cursor = cursor.parentId
          ? this.pages.find((p) => p.id === cursor!.parentId)
          : undefined;
      }
    }

    this.snapshot();
    page.parentId = newParentId;
    page.updatedAt = nowMs;
    this.commit();
    return structuredClone(page);
  }

  /** Soft-trashes `pageId` and cascades `trashed = true` across its entire descendant subtree. */
  public trashPageSubtree(pageId: string, nowMs = Date.now()): number {
    this.requirePage(pageId);
    this.snapshot();

    const toTrash = this.collectSubtreeIds(pageId);
    for (const p of this.pages) {
      if (toTrash.has(p.id)) {
        p.trashed = true;
        p.updatedAt = nowMs;
      }
    }
    this.commit();
    return toTrash.size;
  }

  public restorePageSubtree(pageId: string, nowMs = Date.now()): void {
    const root = this.requirePage(pageId);
    this.snapshot();

    // If original parent is also trashed or missing, promote restored subtree to top-level root
    if (root.parentId !== null) {
      const parent = this.pages.find((p) => p.id === root.parentId);
      if (!parent || parent.trashed) {
        root.parentId = null;
      }
    }

    const subtree = this.collectSubtreeIds(pageId);
    for (const p of this.pages) {
      if (subtree.has(p.id)) {
        p.trashed = false;
        p.updatedAt = nowMs;
      }
    }
    this.commit();
  }

  private collectSubtreeIds(rootId: string): Set<string> {
    const ids = new Set<string>([rootId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const p of this.pages) {
        if (p.parentId && ids.has(p.parentId) && !ids.has(p.id)) {
          ids.add(p.id);
          grew = true;
        }
      }
    }
    return ids;
  }

  public insertBlockAfter(
    pageId: string,
    afterBlockId: string | null,
    init: { type?: BlockType; text?: string; indent?: number } = {},
    nowMs = Date.now()
  ): DocBlock {
    const page = this.requirePage(pageId);
    this.snapshot();

    const block: DocBlock = {
      id: this.genId("blk"),
      type: init.type ?? "paragraph",
      text: init.text ?? "",
      checked: init.type === "todo" ? false : undefined,
      indent: Math.max(0, Math.min(4, init.indent ?? 0)),
    };

    if (afterBlockId === null) {
      page.blocks.push(block);
    } else {
      const idx = page.blocks.findIndex((b) => b.id === afterBlockId);
      if (idx === -1) page.blocks.push(block);
      else page.blocks.splice(idx + 1, 0, block);
    }

    page.updatedAt = nowMs;
    this.commit();
    return structuredClone(block);
  }

  /**
   * Updates block text and automatically evaluates leading slash commands (`/h1`, `/todo`, etc.)
   * or Markdown triggers (`## `, `- [ ] `, `> `) to morph block types inline.
   */
  public updateBlockText(
    pageId: string,
    blockId: string,
    rawText: string,
    applySlashTransform = true,
    nowMs = Date.now()
  ): DocBlock {
    const page = this.requirePage(pageId);
    const block = page.blocks.find((b) => b.id === blockId);
    if (!block) throw new Error(`Block '${blockId}' not found`);

    this.snapshot();
    if (applySlashTransform && block.type !== "code") {
      const morphed = detectBlockTransform(rawText);
      if (morphed) {
        block.type = morphed.type;
        block.text = morphed.cleanText;
        if (morphed.checked !== undefined) block.checked = morphed.checked;
        page.updatedAt = nowMs;
        this.commit();
        return structuredClone(block);
      }
    }

    block.text = rawText;
    page.updatedAt = nowMs;
    this.commit();
    return structuredClone(block);
  }

  public setBlockType(pageId: string, blockId: string, newType: BlockType, nowMs = Date.now()): DocBlock {
    const page = this.requirePage(pageId);
    const block = page.blocks.find((b) => b.id === blockId);
    if (!block) throw new Error(`Block '${blockId}' not found`);

    this.snapshot();
    block.type = newType;
    if (newType === "todo" && block.checked === undefined) block.checked = false;
    if (newType === "divider") block.text = "";
    page.updatedAt = nowMs;
    this.commit();
    return structuredClone(block);
  }

  public toggleTodoBlock(pageId: string, blockId: string, nowMs = Date.now()): DocBlock {
    const page = this.requirePage(pageId);
    const block = page.blocks.find((b) => b.id === blockId);
    if (!block || block.type !== "todo") throw new Error(`Todo block '${blockId}' not found`);

    this.snapshot();
    block.checked = !block.checked;
    page.updatedAt = nowMs;
    this.commit();
    return structuredClone(block);
  }

  public indentBlock(pageId: string, blockId: string, delta: -1 | 1, nowMs = Date.now()): DocBlock {
    const page = this.requirePage(pageId);
    const block = page.blocks.find((b) => b.id === blockId);
    if (!block) throw new Error(`Block '${blockId}' not found`);

    this.snapshot();
    block.indent = Math.max(0, Math.min(4, block.indent + delta));
    page.updatedAt = nowMs;
    this.commit();
    return structuredClone(block);
  }

  public moveBlockOrder(pageId: string, blockId: string, direction: -1 | 1, nowMs = Date.now()): boolean {
    const page = this.requirePage(pageId);
    const idx = page.blocks.findIndex((b) => b.id === blockId);
    const targetIdx = idx + direction;
    if (idx === -1 || targetIdx < 0 || targetIdx >= page.blocks.length) {
      return false;
    }

    this.snapshot();
    const [moved] = page.blocks.splice(idx, 1);
    page.blocks.splice(targetIdx, 0, moved!);
    page.updatedAt = nowMs;
    this.commit();
    return true;
  }

  public deleteBlock(pageId: string, blockId: string, nowMs = Date.now()): void {
    const page = this.requirePage(pageId);
    if (page.blocks.length <= 1) {
      // Always retain at least one empty paragraph block on a page
      this.snapshot();
      page.blocks[0] = { id: this.genId("blk"), type: "paragraph", text: "", indent: 0 };
      page.updatedAt = nowMs;
      this.commit();
      return;
    }

    this.snapshot();
    page.blocks = page.blocks.filter((b) => b.id !== blockId);
    page.updatedAt = nowMs;
    this.commit();
  }

  public getPageTree(): PageTreeNode[] {
    const active = this.pages.filter((p) => !p.trashed);
    const childrenByParent = new Map<string | null, WorkspacePage[]>();

    for (const p of active) {
      const list = childrenByParent.get(p.parentId) ?? [];
      list.push(p);
      childrenByParent.set(p.parentId, list);
    }

    const build = (parentId: string | null, depth: number): PageTreeNode[] => {
      const kids = childrenByParent.get(parentId) ?? [];
      return kids.map((page) => ({
        page: structuredClone(page),
        depth,
        children: build(page.id, depth + 1),
      }));
    };

    return build(null, 0);
  }

  public getBreadcrumbs(pageId: string): Array<{ id: string; title: string; icon: string }> {
    const trail: Array<{ id: string; title: string; icon: string }> = [];
    let curr = this.pages.find((p) => p.id === pageId);
    const guard = new Set<string>();

    while (curr && !guard.has(curr.id)) {
      guard.add(curr.id);
      trail.unshift({ id: curr.id, title: curr.title, icon: curr.icon });
      curr = curr.parentId ? this.pages.find((p) => p.id === curr!.parentId) : undefined;
    }
    return trail;
  }

  /**
   * Computes incoming `[[Wiki-Link]]` backlinks pointing to `targetPageId` by matching
   * normalized page titles across all active workspace blocks.
   */
  public getBacklinks(targetPageId: string): BacklinkRef[] {
    const target = this.pages.find((p) => p.id === targetPageId && !p.trashed);
    if (!target) return [];
    const targetKey = target.title.trim().toLowerCase();

    const refs: BacklinkRef[] = [];
    for (const page of this.pages) {
      if (page.trashed || page.id === targetPageId) continue;
      for (const blk of page.blocks) {
        const links = extractWikiLinks(blk.text);
        if (links.some((l) => l.toLowerCase() === targetKey)) {
          refs.push({
            sourcePageId: page.id,
            sourcePageTitle: page.title,
            blockId: blk.id,
            excerpt: blk.text,
          });
        }
      }
    }
    return refs;
  }

  public findPageByTitle(title: string): WorkspacePage | null {
    const key = title.trim().toLowerCase();
    const match = this.pages.find((p) => !p.trashed && p.title.trim().toLowerCase() === key);
    return match ? structuredClone(match) : null;
  }

  public searchWorkspace(rawQuery: string): SearchHit[] {
    const q = rawQuery.trim().toLowerCase();
    if (!q) return [];

    const hits: SearchHit[] = [];
    for (const p of this.pages) {
      if (p.trashed) continue;
      if (p.title.toLowerCase().includes(q)) {
        hits.push({
          pageId: p.id,
          pageTitle: p.title,
          blockId: null,
          snippet: `Page Title: ${p.title}`,
        });
      }
      for (const b of p.blocks) {
        if (b.text.toLowerCase().includes(q)) {
          hits.push({
            pageId: p.id,
            pageTitle: p.title,
            blockId: b.id,
            snippet: b.text.slice(0, 120),
          });
        }
      }
    }
    return hits;
  }

  public exportPageMarkdown(pageId: string): string {
    const page = this.requirePage(pageId);
    return blocksToMarkdown(page.title, page.blocks);
  }

  public importMarkdownAsPage(
    title: string,
    markdown: string,
    parentId: string | null = null,
    nowMs = Date.now()
  ): WorkspacePage {
    const parsedBlocks = markdownToBlocks(markdown, () => this.genId("blk"));
    // Strip duplicate top-level `# Title` if first block matches title
    if (
      parsedBlocks.length > 1 &&
      parsedBlocks[0]?.type === "heading1" &&
      parsedBlocks[0].text.trim().toLowerCase() === title.trim().toLowerCase()
    ) {
      parsedBlocks.shift();
    }
    return this.createPage(
      {
        title,
        parentId,
        blocks: parsedBlocks.map((b) => ({ ...b })),
      },
      nowMs
    );
  }

  public undo(): boolean {
    const prev = this.undoStack.pop();
    if (!prev) return false;
    this.redoStack.push(structuredClone(this.pages));
    this.pages = prev;
    this.commit();
    return true;
  }

  public redo(): boolean {
    const next = this.redoStack.pop();
    if (!next) return false;
    this.undoStack.push(structuredClone(this.pages));
    this.pages = next;
    this.commit();
    return true;
  }

  public getPage(pageId: string): WorkspacePage | null {
    const p = this.pages.find((item) => item.id === pageId);
    return p ? structuredClone(p) : null;
  }

  public listActivePages(): WorkspacePage[] {
    return this.pages.filter((p) => !p.trashed).map((p) => structuredClone(p));
  }

  public listTrashedPages(): WorkspacePage[] {
    return this.pages.filter((p) => p.trashed).map((p) => structuredClone(p));
  }

  private requirePage(pageId: string): WorkspacePage {
    const p = this.pages.find((item) => item.id === pageId);
    if (!p) throw new Error(`Page '${pageId}' not found`);
    return p;
  }
}
