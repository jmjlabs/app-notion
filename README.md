# app-notion

Hierarchical block-based knowledge workspace and bidirectional graph engine built with strict TypeScript and Bun, featuring cycle-safe nested page trees, 10 typed slash-command blocks, real-time `[[Wiki-Link]]` backlink indexing, and lossless CommonMark/GFM Markdown serialization.

Live Demo: `https://jmjlabs.github.io/app-notion/`

---

## System Intention & Functional Specification

The engineering goal of `app-notion` is to model a structured block-AST document workspace where every paragraph, heading, checklist task, callout, and code snippet is an independently addressable, reorderable node inside a hierarchical page graph:

1. **Cycle-Safe Hierarchical Page Tree & Breadcrumbs:** Supports arbitrary-depth parent/child subpages, ancestor breadcrumb navigation, cascading subtree soft-trash & restoration, and parent-pointer cycle detection (`movePage`).
2. **10 Typed Document Blocks & Inline Slash/Markdown Morphing:** Models documents as ordered `DocBlock` sequences (`paragraph`, `heading1..3`, `todo`, `bullet`, `quote`, `code`, `callout`, `divider`) supporting live transformation via `/h1`, `/todo`, `/code`, `/callout`, `/hr` or CommonMark prefixes (`## `, `- [ ] `, `> `, `---`), 5-level `Tab` indentation, and vertical block reordering.
3. **Bidirectional `[[Wiki-Links]]` & Incoming Backlink Graph:** Parses `[[Target Page]]` and `[[Target Page|Alias]]` references across all active blocks, automatically rendering clickable page jumps (creating missing target pages on demand) and computing live **Incoming Backlinks** per page.
4. **Lossless Block AST $\leftrightarrow$ Markdown Serialization:** Exports any page's typed block structure to clean CommonMark/GFM `.md` files (preserving fenced code languages, nested task states, and `[!NOTE]` callouts) and imports raw Markdown back into typed blocks.
5. **Command Search (`Ctrl+K`) & Undo/Redo History:** Provides workspace-wide search across page titles and block contents alongside a 30-step structural Undo/Redo stack.

---

## Architecture & Data Flow

```text
+-------------------------------------------------------------------------+
|        Browser Block Editor / Slash Commands / Command Search           |
|   Page Tree Sidebar  |  Typed Block Rows (/cmd)  |  Backlinks Panel     |
+-----------+----------+-------------+-------------+-----------+----------+
            |                        |                         |
            v                        v                         v
+-------------------------------------------------------------------------+
|                     NotionWorkspace (Document Graph)                    |
|  - Ancestor-walk cycle guard on page reparenting                        |
|  - Cascading subtree soft-trash & orphan-parent root promotion          |
|  - [[Wiki-Link]] graph scanner & full-workspace block search            |
|  - 30-depth structural Undo / Redo snapshot stack                       |
+-------------------+---------------------------------+-------------------+
                    |                                 |
                    v                                 v
     +------------------------------+   +------------------------------+
     |   Markdown AST Serializer    |   |       WorkspaceStorage       |
     | - Slash & GFM prefix parser  |   | - LocalWorkspaceStorage      |
     | - blocks <-> CommonMark .md  |   | - MemoryWorkspaceStorage     |
     +------------------------------+   +------------------------------+
```

---

## Module Responsibilities

| Module | Path | Responsibility |
| :--- | :--- | :--- |
| **Types & Contracts** | `src/types.ts` | `BlockType` union, `DocBlock` AST schema, `WorkspacePage` node, `PageTreeNode`, and `BacklinkRef` descriptors. |
| **Markdown & Slash Parser** | `src/markdown.ts` | Slash-command & live Markdown prefix detector, `[[Wiki-Link]]` regex parser, and bidirectional `DocBlock[]` $\leftrightarrow$ Markdown serializer. |
| **Workspace Graph Engine** | `src/workspace.ts` | Hierarchical page CRUD, cycle-safe reparenting, subtree trash/restore, block insertion/morphing/reordering, backlinks, and Undo/Redo. |
| **Web Client & Styling** | `src/main.ts`, `public/*` | Two-pane `#FAF9F6` / `#111312` editorial block editor, `Enter` block splitting, `Tab` indentation, and `Ctrl+K` quick-jump search. |

---

## Design Decisions & Trade-offs

1. **Flat Normalized Page Store + Adjacency `parentId` vs. Deeply Nested JSON Trees**
   - *Decision:* Persist pages as a flat `WorkspacePage[]` array referencing `parentId: string | null`, materializing `PageTreeNode[]` on demand in $O(P)$ via a `Map<parentId, WorkspacePage[]>`.
   - *Trade-off:* Eliminates recursive tree traversal for $O(1)$ page lookups, simplifies cross-branch reparenting to a single pointer update after an $O(D)$ ancestor cycle check, and keeps `[[Wiki-Link]]` backlink scans linear.
2. **Orphan-Safe Subtree Restoration**
   - *Decision:* When restoring a trashed child page whose original `parentId` is still in Trash (or deleted), automatically promote the restored page to a top-level workspace root (`parentId = null`).
   - *Trade-off:* Prevents "invisible zombie pages" where a restored page has `trashed = false` yet remains unreachable in the sidebar tree because its parent is still trashed.
3. **Minimum-One-Block Page Invariant**
   - *Decision:* Deleting the final remaining block on a page resets it to an empty `paragraph` block rather than leaving `blocks: []`.
   - *Trade-off:* Guarantees the user always has a focusable cursor target in the editor canvas without special empty-state branches.

---

## Time & Space Complexity

| Operation | Time Complexity | Space Complexity | Notes |
| :--- | :---: | :---: | :--- |
| Page Tree Materialization | $O(P)$ | $O(P)$ | Single hash-map grouping pass over $P$ active pages. |
| Cycle-Safe `movePage` | $O(D)$ | $O(1)$ | Walks ancestor chain of depth $D \le P$. |
| Backlink Graph Query | $O(B_{	ext{total}})$ | $O(K)$ | Scans active blocks across workspace; returns $K$ incoming references. |
| Block $\leftrightarrow$ Markdown Export | $O(B_p \cdot L)$ | $O(B_p \cdot L)$ | Linear in block count $B_p$ and line length $L$ of the target page. |

---

## Edge Cases Handled

- **Ancestral Reparenting Cycles (`A -> B -> C`, moving `A` under `C`):** Walks `newParentId` upward to `null` prior to mutation and throws a deterministic cycle error if `pageId` appears anywhere in the ancestor chain.
- **Slash Commands Inside Code Blocks:** `applySlashTransform` is explicitly bypassed when `block.type === "code"` so typing comments or paths like `/etc/hosts` or `/h1` inside a code snippet never accidentally morphs the code block into a heading.
- **Trashed Pages Polluting Backlinks & Search:** `getBacklinks` and `searchWorkspace` filter out `trashed` pages immediately so soft-deleted drafts never surface broken incoming references.
- **Fenced Code Blocks Containing `#` Lines During Markdown Import:** Stateful `inFence` tracking ensures `# shell comments` or `---` inside triple-backtick code fences remain verbatim code lines rather than splitting into Heading or Divider blocks.

---

## Usage & Verification Commands

```bash
# Install dependencies
bun install

# Typecheck & lint strict TypeScript
make lint

# Run unit & integration test suite
make test

# Build production static bundle into ./dist
make build

# Preview static site locally
make serve
```

---

## Key Engineering Learnings

- **Live Prefix Morphing Bridges Rich Editors and Plaintext Speed:** Evaluating slash commands (`/todo`, `/h2`) and GFM prefixes (`- [ ] `, `## `) at the model boundary gives keyboard users raw Markdown authoring speed while storing clean, strongly typed AST nodes for rendering and reordering.
- **On-Demand Wiki-Link Creation Lowers Friction:** Allowing `[[Nonexistent Page]]` clicks to synthesize and link a child page immediately turns top-down outlining into a natural knowledge-graph workflow.

---

## License

MIT License © 2026 Jinto Josan / jmjlabs
