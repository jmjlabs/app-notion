export type BlockType =
  | "paragraph"
  | "heading1"
  | "heading2"
  | "heading3"
  | "todo"
  | "bullet"
  | "quote"
  | "code"
  | "callout"
  | "divider";

export interface DocBlock {
  id: string;
  type: BlockType;
  text: string;
  checked?: boolean;
  language?: string;
  indent: number; // 0..4
}

export interface WorkspacePage {
  id: string;
  parentId: string | null;
  title: string;
  icon: string;
  blocks: DocBlock[];
  favorite: boolean;
  trashed: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface PageTreeNode {
  page: WorkspacePage;
  depth: number;
  children: PageTreeNode[];
}

export interface BacklinkRef {
  sourcePageId: string;
  sourcePageTitle: string;
  blockId: string;
  excerpt: string;
}

export interface SearchHit {
  pageId: string;
  pageTitle: string;
  blockId: string | null;
  snippet: string;
}

export interface WorkspaceStorage {
  load(): WorkspacePage[];
  save(pages: WorkspacePage[]): void;
}
