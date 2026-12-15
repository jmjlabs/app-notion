import { extractWikiLinks } from "./markdown";
import type { BlockType, DocBlock, PageTreeNode } from "./types";
import { LocalWorkspaceStorage, NotionWorkspace } from "./workspace";

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function seedStarterWorkspace(ws: NotionWorkspace): string {
  const active = ws.listActivePages();
  if (active.length > 0) return active[0]!.id;

  const root = ws.createPage({
    title: "Systems Engineering Handbook",
    icon: "▪",
    blocks: [
      {
        type: "callout",
        text: "Structured block AST workspace with bidirectional [[Storage Engine Spec]] backlinks.",
      },
      { type: "heading2", text: "Core Architectural Principles" },
      {
        type: "todo",
        text: "Enforce cycle-safe hierarchical page reparenting",
        checked: true,
      },
      {
        type: "todo",
        text: "Serialize blocks cleanly to CommonMark Markdown",
        checked: true,
      },
      {
        type: "code",
        text: "type BlockId = string;\nconst invariant = 'zero-gradients';",
        language: "typescript",
      },
    ],
  });

  ws.createPage({
    title: "Storage Engine Spec",
    parentId: root.id,
    icon: "▫",
    blocks: [
      {
        type: "paragraph",
        text: "Child specification linked directly from [[Systems Engineering Handbook]].",
      },
      {
        type: "quote",
        text: "Data structures outlive transient UI frameworks.",
      },
    ],
  });

  return root.id;
}

function bootstrap(): void {
  const ws = new NotionWorkspace(new LocalWorkspaceStorage());
  let currentPageId = seedStarterWorkspace(ws);

  const searchInput = document.getElementById("quick-search") as HTMLInputElement | null;
  const searchResults = document.getElementById("search-results");
  const newRootBtn = document.getElementById("new-root-btn");
  const newChildBtn = document.getElementById("new-child-btn");
  const pageTreeEl = document.getElementById("page-tree");
  const trashListEl = document.getElementById("trash-list");

  const breadcrumbsEl = document.getElementById("breadcrumbs");
  const titleInput = document.getElementById("page-title-input") as HTMLInputElement | null;
  const blocksContainer = document.getElementById("blocks-container");
  const appendBlockBtn = document.getElementById("append-block-btn");
  const backlinksList = document.getElementById("backlinks-list");

  const undoBtn = document.getElementById("undo-btn");
  const redoBtn = document.getElementById("redo-btn");
  const exportMdBtn = document.getElementById("export-md-btn");
  const trashPageBtn = document.getElementById("trash-page-btn");

  const ensureValidCurrentPage = (): void => {
    const curr = ws.getPage(currentPageId);
    if (curr && !curr.trashed) return;
    const active = ws.listActivePages();
    if (active.length > 0) {
      currentPageId = active[0]!.id;
    } else {
      currentPageId = ws.createPage({ title: "Workspace Root" }).id;
    }
  };

  const flattenTreeHtml = (nodes: PageTreeNode[]): string =>
    nodes
      .map((node) => {
        const padLeft = 8 + node.depth * 14;
        const activeCls = node.page.id === currentPageId ? "active" : "";
        return `<button type="button" class="tree-item ${activeCls}" style="padding-left:${padLeft}px" data-page-id="${node.page.id}">
          <span>${escapeHtml(node.page.icon)} ${escapeHtml(node.page.title)}</span>
        </button>${flattenTreeHtml(node.children)}`;
      })
      .join("");

  const renderBlockRow = (b: DocBlock): string => {
    const indentPx = b.indent * 22;
    let prefixHtml = `<span style="font-family:var(--mono);font-size:0.75rem;color:var(--muted)">⋮⋮</span>`;
    if (b.type === "todo") {
      prefixHtml = `<input type="checkbox" data-todo="${b.id}" ${b.checked ? "checked" : ""} />`;
    } else if (b.type === "bullet") {
      prefixHtml = `<span>&bull;</span>`;
    } else if (b.type === "callout") {
      prefixHtml = `<strong>!</strong>`;
    }

    const wikiTargets = extractWikiLinks(b.text);
    const wikiBar =
      wikiTargets.length > 0
        ? `<div class="wikilink-bar">Links: ${wikiTargets
            .map(
              (t) =>
                `<a href="#" class="wikilink" data-jump-title="${escapeHtml(t)}">[[${escapeHtml(t)}]]</a>`
            )
            .join(" ")}</div>`
        : "";

    const types: BlockType[] = [
      "paragraph",
      "heading1",
      "heading2",
      "heading3",
      "todo",
      "bullet",
      "quote",
      "code",
      "callout",
      "divider",
    ];

    const selectOptions = types
      .map((t) => `<option value="${t}" ${b.type === t ? "selected" : ""}>${t}</option>`)
      .join("");

    const bodyField =
      b.type === "divider"
        ? `<div style="height:2px"></div>`
        : `<div>
            <textarea class="block-input" rows="${Math.max(1, b.text.split("\n").length)}" data-blk-input="${b.id}" placeholder="Type text or /cmd...">${escapeHtml(b.text)}</textarea>
            ${wikiBar}
          </div>`;

    return `<div class="block-row blk-${b.type}" style="margin-left:${indentPx}px" data-blk-row="${b.id}">
      <div>${prefixHtml}</div>
      ${bodyField}
      <div class="block-controls">
        <select data-blk-type="${b.id}" aria-label="Block Type">${selectOptions}</select>
        <button type="button" data-blk-up="${b.id}" title="Move Up">&uarr;</button>
        <button type="button" data-blk-down="${b.id}" title="Move Down">&darr;</button>
        <button type="button" data-blk-del="${b.id}" title="Delete Block">&times;</button>
      </div>
    </div>`;
  };

  const renderWorkspace = (): void => {
    ensureValidCurrentPage();
    const page = ws.getPage(currentPageId)!;

    if (pageTreeEl) {
      pageTreeEl.innerHTML = flattenTreeHtml(ws.getPageTree());
    }

    if (trashListEl) {
      const trashed = ws.listTrashedPages();
      trashListEl.innerHTML =
        trashed.length === 0
          ? `<span style="font-family:var(--mono);font-size:0.72rem;color:var(--muted)">Empty</span>`
          : trashed
              .map(
                (t) =>
                  `<button type="button" class="tree-item" data-restore-id="${t.id}">↺ ${escapeHtml(t.title)}</button>`
              )
              .join("");
    }

    if (breadcrumbsEl) {
      const crumbs = ws.getBreadcrumbs(currentPageId);
      breadcrumbsEl.innerHTML = crumbs
        .map(
          (c, idx) =>
            `${idx > 0 ? "<span>/</span>" : ""}<a href="#" data-crumb="${c.id}">${escapeHtml(c.title)}</a>`
        )
        .join("");
    }

    if (titleInput && document.activeElement !== titleInput) {
      titleInput.value = page.title;
    }

    if (blocksContainer) {
      blocksContainer.innerHTML = page.blocks.map(renderBlockRow).join("");
    }

    if (backlinksList) {
      const backlinks = ws.getBacklinks(currentPageId);
      backlinksList.innerHTML =
        backlinks.length === 0
          ? `<p style="font-family:var(--mono);font-size:0.75rem;color:var(--muted)">No incoming [[${escapeHtml(page.title)}]] references yet.</p>`
          : backlinks
              .map(
                (ref) =>
                  `<div class="backlink-card" data-page-id="${ref.sourcePageId}">
                    <strong>${escapeHtml(ref.sourcePageTitle)}</strong>
                    <div style="color:var(--muted);margin-top:0.2rem">${escapeHtml(ref.excerpt)}</div>
                  </div>`
              )
              .join("");
    }
  };

  pageTreeEl?.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-page-id]");
    if (!btn || !btn.dataset.pageId) return;
    currentPageId = btn.dataset.pageId;
    renderWorkspace();
  });

  trashListEl?.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-restore-id]");
    if (!btn || !btn.dataset.restoreId) return;
    ws.restorePageSubtree(btn.dataset.restoreId);
    currentPageId = btn.dataset.restoreId;
    renderWorkspace();
  });

  breadcrumbsEl?.addEventListener("click", (e) => {
    const link = (e.target as HTMLElement).closest<HTMLElement>("[data-crumb]");
    if (!link || !link.dataset.crumb) return;
    e.preventDefault();
    currentPageId = link.dataset.crumb;
    renderWorkspace();
  });

  backlinksList?.addEventListener("click", (e) => {
    const card = (e.target as HTMLElement).closest<HTMLElement>("[data-page-id]");
    if (!card || !card.dataset.pageId) return;
    currentPageId = card.dataset.pageId;
    renderWorkspace();
  });

  titleInput?.addEventListener("change", () => {
    ws.renamePage(currentPageId, titleInput.value);
    renderWorkspace();
  });

  blocksContainer?.addEventListener("change", (e) => {
    const target = e.target as HTMLElement;
    if (target instanceof HTMLTextAreaElement && target.dataset.blkInput) {
      ws.updateBlockText(currentPageId, target.dataset.blkInput, target.value, true);
      renderWorkspace();
      return;
    }
    if (target instanceof HTMLSelectElement && target.dataset.blkType) {
      ws.setBlockType(currentPageId, target.dataset.blkType, target.value as BlockType);
      renderWorkspace();
      return;
    }
    if (target instanceof HTMLInputElement && target.dataset.todo) {
      ws.toggleTodoBlock(currentPageId, target.dataset.todo);
      renderWorkspace();
    }
  });

  blocksContainer?.addEventListener("keydown", (e) => {
    const target = e.target as HTMLElement;
    if (!(target instanceof HTMLTextAreaElement) || !target.dataset.blkInput) return;
    const blkId = target.dataset.blkInput;
    const page = ws.getPage(currentPageId);
    const blk = page?.blocks.find((b) => b.id === blkId);
    if (!blk) return;

    if (e.key === "Tab") {
      e.preventDefault();
      ws.updateBlockText(currentPageId, blkId, target.value, false);
      ws.indentBlock(currentPageId, blkId, e.shiftKey ? -1 : 1);
      renderWorkspace();
      return;
    }

    if (e.key === "Enter" && !e.shiftKey && blk.type !== "code") {
      e.preventDefault();
      ws.updateBlockText(currentPageId, blkId, target.value, true);
      const created = ws.insertBlockAfter(currentPageId, blkId, {
        type: blk.type === "todo" || blk.type === "bullet" ? blk.type : "paragraph",
        indent: blk.indent,
      });
      renderWorkspace();
      const nextEl = blocksContainer.querySelector<HTMLTextAreaElement>(
        `textarea[data-blk-input="${created.id}"]`
      );
      nextEl?.focus();
    }
  });

  blocksContainer?.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const jump = target.closest<HTMLElement>("[data-jump-title]");
    if (jump?.dataset.jumpTitle) {
      e.preventDefault();
      const found = ws.findPageByTitle(jump.dataset.jumpTitle);
      if (found) {
        currentPageId = found.id;
      } else {
        const created = ws.createPage({ title: jump.dataset.jumpTitle, parentId: currentPageId });
        currentPageId = created.id;
      }
      renderWorkspace();
      return;
    }

    const up = target.closest<HTMLButtonElement>("[data-blk-up]");
    if (up?.dataset.blkUp) {
      ws.moveBlockOrder(currentPageId, up.dataset.blkUp, -1);
      renderWorkspace();
      return;
    }
    const down = target.closest<HTMLButtonElement>("[data-blk-down]");
    if (down?.dataset.blkDown) {
      ws.moveBlockOrder(currentPageId, down.dataset.blkDown, 1);
      renderWorkspace();
      return;
    }
    const del = target.closest<HTMLButtonElement>("[data-blk-del]");
    if (del?.dataset.blkDel) {
      ws.deleteBlock(currentPageId, del.dataset.blkDel);
      renderWorkspace();
    }
  });

  appendBlockBtn?.addEventListener("click", () => {
    ws.insertBlockAfter(currentPageId, null, { type: "paragraph" });
    renderWorkspace();
  });

  newRootBtn?.addEventListener("click", () => {
    const p = ws.createPage({ title: "New Root Page" });
    currentPageId = p.id;
    renderWorkspace();
  });

  newChildBtn?.addEventListener("click", () => {
    const p = ws.createPage({ title: "New Subpage", parentId: currentPageId });
    currentPageId = p.id;
    renderWorkspace();
  });

  trashPageBtn?.addEventListener("click", () => {
    ws.trashPageSubtree(currentPageId);
    renderWorkspace();
  });

  undoBtn?.addEventListener("click", () => {
    ws.undo();
    renderWorkspace();
  });

  redoBtn?.addEventListener("click", () => {
    ws.redo();
    renderWorkspace();
  });

  exportMdBtn?.addEventListener("click", () => {
    const page = ws.getPage(currentPageId);
    if (!page) return;
    const md = ws.exportPageMarkdown(currentPageId);
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${page.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md`;
    a.click();
  });

  searchInput?.addEventListener("input", () => {
    if (!searchResults) return;
    const q = searchInput.value.trim();
    if (!q) {
      searchResults.style.display = "none";
      return;
    }
    const hits = ws.searchWorkspace(q);
    searchResults.style.display = "block";
    searchResults.innerHTML =
      hits.length === 0
        ? `<div class="search-hit" style="color:var(--muted)">No matches</div>`
        : hits
            .slice(0, 12)
            .map(
              (h) =>
                `<div class="search-hit" data-hit-page="${h.pageId}">
                  <strong>${escapeHtml(h.pageTitle)}</strong>
                  <div style="color:var(--muted)">${escapeHtml(h.snippet)}</div>
                </div>`
            )
            .join("");
  });

  searchResults?.addEventListener("click", (e) => {
    const hit = (e.target as HTMLElement).closest<HTMLElement>("[data-hit-page]");
    if (!hit || !hit.dataset.hitPage) return;
    currentPageId = hit.dataset.hitPage;
    if (searchResults) searchResults.style.display = "none";
    if (searchInput) searchInput.value = "";
    renderWorkspace();
  });

  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.code === "KeyK") {
      e.preventDefault();
      searchInput?.focus();
    }
  });

  renderWorkspace();
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  bootstrap();
}
