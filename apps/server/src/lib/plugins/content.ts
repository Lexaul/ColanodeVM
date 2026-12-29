import type { Readable } from 'node:stream';

import { sql } from 'kysely';

import {
  type Block,
  type DocumentContent,
  extractNodeRole,
  FileStatus,
  type FileSubtype,
  hasNodeRole,
  type Node,
  type NodeAttributes,
} from '@colanode/core';
import { database } from '@colanode/server/data/database';
import { fetchNodeTree, mapNode } from '@colanode/server/lib/nodes';
import { storage } from '@colanode/server/lib/storage';

export interface AccessibleSpaceSummary {
  id: string;
  name: string;
  createdAt: string;
}

export interface AccessiblePageSummary {
  id: string;
  title: string;
  spaceId: string;
  spaceName: string;
  parentId: string | null;
  createdAt: string;
  updatedAt: string | null;
}

export interface AccessiblePageDetail extends AccessiblePageSummary {
  text: string;
  childPageIds: string[];
}

export interface AccessibleFileSummary {
  id: string;
  name: string;
  originalName: string;
  subtype: FileSubtype;
  mimeType: string;
  extension: string;
  size: number;
  createdAt: string;
}

export type PageDetailResult =
  | { status: 'not_found' }
  | { status: 'forbidden' }
  | { status: 'ok'; page: AccessiblePageDetail };

export type PageFilesResult =
  | { status: 'not_found' }
  | { status: 'forbidden' }
  | { status: 'ok'; files: AccessibleFileSummary[] };

export type FileDownloadResult =
  | { status: 'not_found' }
  | { status: 'forbidden' }
  | {
      status: 'ok';
      stream: Readable;
      contentType: string;
      filename: string;
      size: number;
    };

const getPageTitle = (node: Node): string => {
  if (node.type === 'page' && typeof node.name === 'string') {
    return node.name;
  }

  return '';
};

const extractLeafText = (block: Block): string => {
  if (!Array.isArray(block.content)) {
    return '';
  }

  const parts: string[] = [];
  for (const leaf of block.content) {
    if (leaf && typeof leaf.text === 'string') {
      parts.push(leaf.text);
    }
  }

  return parts.join('');
};

const compareBlockIndex = (a: Block, b: Block): number => {
  if (a.index < b.index) {
    return -1;
  }
  if (a.index > b.index) {
    return 1;
  }
  return a.id.localeCompare(b.id);
};

export const extractDocumentPlainText = (
  content: DocumentContent | string | null | undefined,
  documentId?: string
): string => {
  if (!content) {
    return '';
  }

  let parsed: unknown = content;
  if (typeof content === 'string') {
    try {
      parsed = JSON.parse(content);
    } catch {
      return '';
    }
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !('blocks' in parsed) ||
    !parsed.blocks ||
    typeof parsed.blocks !== 'object'
  ) {
    return '';
  }

  const blocksRecord = parsed.blocks as Record<string, Block>;
  const blocks = Object.values(blocksRecord).filter(
    (block): block is Block =>
      Boolean(block) &&
      typeof block === 'object' &&
      typeof block.id === 'string' &&
      typeof block.type === 'string'
  );

  if (blocks.length === 0) {
    return '';
  }

  const blockIds = new Set(blocks.map((block) => block.id));
  const childrenByParent = new Map<string, Block[]>();
  const roots: Block[] = [];

  for (const block of blocks) {
    const isRoot =
      !block.parentId ||
      block.parentId === documentId ||
      !blockIds.has(block.parentId);

    if (isRoot) {
      roots.push(block);
      continue;
    }

    const list = childrenByParent.get(block.parentId);
    if (list) {
      list.push(block);
    } else {
      childrenByParent.set(block.parentId, [block]);
    }
  }

  roots.sort(compareBlockIndex);
  for (const list of childrenByParent.values()) {
    list.sort(compareBlockIndex);
  }

  const lines: string[] = [];
  const visited = new Set<string>();

  const walk = (block: Block, depth: number, prefix = ''): void => {
    if (visited.has(block.id)) {
      return;
    }
    visited.add(block.id);

    const indent = depth > 0 ? '  '.repeat(Math.min(depth, 4)) : '';
    const text = extractLeafText(block).trim();

    if (block.type === 'taskItem') {
      const checked = block.attrs?.checked === true;
      const marker = checked ? '[x] ' : '[ ] ';
      const children = childrenByParent.get(block.id) ?? [];

      if (text.length > 0) {
        lines.push(`${indent}${marker}${text}`);
      } else if (children.length > 0) {
        const firstChild = children[0]!;
        walk(firstChild, depth, marker);
        for (const child of children.slice(1)) {
          walk(child, depth + 1);
        }
        return;
      }

      for (const child of children) {
        walk(child, depth + 1);
      }
      return;
    }

    if (text.length > 0) {
      lines.push(`${indent}${prefix}${text}`);
    }

    const children = childrenByParent.get(block.id) ?? [];
    for (const child of children) {
      walk(child, block.type === 'bulletList' || block.type === 'orderedList' || block.type === 'taskList' ? depth : depth + (block.type === 'listItem' ? 1 : 0));
    }
  };

  for (const root of roots) {
    walk(root, 0);
  }

  return lines.join('\n');
};

export const getAccessibleRootIds = async (
  workspaceId: string,
  userId: string
): Promise<string[]> => {
  const rows = await database
    .selectFrom('collaborations')
    .select('node_id')
    .where('workspace_id', '=', workspaceId)
    .where('collaborator_id', '=', userId)
    .where('deleted_at', 'is', null)
    .where(sql<boolean>`collaborations.role::text <> 'none'`)
    .execute();

  return rows.map((row) => row.node_id);
};

const getSpaceNameFromAttrs = (attrs: NodeAttributes | null): string => {
  if (attrs && attrs.type === 'space' && typeof attrs.name === 'string') {
    const trimmed = attrs.name.trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return 'Untitled Space';
};

export const listAccessibleSpaces = async (input: {
  workspaceId: string;
  userId: string;
}): Promise<AccessibleSpaceSummary[]> => {
  const accessibleRootIds = await getAccessibleRootIds(
    input.workspaceId,
    input.userId
  );

  if (accessibleRootIds.length === 0) {
    return [];
  }

  const rows = await database
    .selectFrom('nodes')
    .select(['id', 'attributes', 'created_at'])
    .where('workspace_id', '=', input.workspaceId)
    .where('type', '=', 'space')
    .where('id', 'in', accessibleRootIds)
    .orderBy('created_at', 'asc')
    .execute();

  return rows.map((row) => ({
    id: row.id,
    name: getSpaceNameFromAttrs(row.attributes as NodeAttributes | null),
    createdAt: row.created_at.toISOString(),
  }));
};

export const listAccessiblePages = async (input: {
  workspaceId: string;
  userId: string;
  limit: number;
  cursor?: string;
  spaceId?: string;
}): Promise<{ pages: AccessiblePageSummary[]; nextCursor: string | null }> => {
  const accessibleRootIds = await getAccessibleRootIds(
    input.workspaceId,
    input.userId
  );

  if (accessibleRootIds.length === 0) {
    return { pages: [], nextCursor: null };
  }

  const targetRoots = input.spaceId
    ? accessibleRootIds.filter((id) => id === input.spaceId)
    : accessibleRootIds;

  if (targetRoots.length === 0) {
    return { pages: [], nextCursor: null };
  }

  let query = database
    .selectFrom('nodes')
    .select([
      'id',
      'parent_id',
      'root_id',
      'attributes',
      'created_at',
      'updated_at',
    ])
    .where('workspace_id', '=', input.workspaceId)
    .where('type', '=', 'page')
    .where('root_id', 'in', targetRoots)
    .orderBy('id', 'asc')
    .limit(input.limit + 1);

  if (input.cursor) {
    query = query.where('id', '>', input.cursor);
  }

  const rows = await query.execute();
  const hasMore = rows.length > input.limit;
  const pageRows = hasMore ? rows.slice(0, input.limit) : rows;

  const spaceIds = Array.from(new Set(pageRows.map((row) => row.root_id)));
  const spaceNameMap = new Map<string, string>();
  if (spaceIds.length > 0) {
    const spaceRows = await database
      .selectFrom('nodes')
      .select(['id', 'attributes'])
      .where('workspace_id', '=', input.workspaceId)
      .where('type', '=', 'space')
      .where('id', 'in', spaceIds)
      .execute();
    for (const sp of spaceRows) {
      spaceNameMap.set(
        sp.id,
        getSpaceNameFromAttrs(sp.attributes as NodeAttributes | null)
      );
    }
  }

  const pages: AccessiblePageSummary[] = pageRows.map((row) => {
    const attrs = row.attributes as NodeAttributes | null;
    const title =
      attrs && attrs.type === 'page' && typeof attrs.name === 'string'
        ? attrs.name
        : '';
    return {
      id: row.id,
      title,
      spaceId: row.root_id,
      spaceName: spaceNameMap.get(row.root_id) ?? 'Untitled Space',
      parentId: row.parent_id,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at ? row.updated_at.toISOString() : null,
    };
  });

  const nextCursor =
    hasMore && pageRows.length > 0 ? pageRows[pageRows.length - 1]!.id : null;

  return { pages, nextCursor };
};

export const getAccessiblePageById = async (input: {
  workspaceId: string;
  userId: string;
  pageId: string;
}): Promise<PageDetailResult> => {
  const tree = await fetchNodeTree(input.pageId);
  if (tree.length === 0) {
    return { status: 'not_found' };
  }

  const leaf = tree[tree.length - 1]!;
  if (
    leaf.id !== input.pageId ||
    leaf.workspace_id !== input.workspaceId ||
    leaf.type !== 'page'
  ) {
    return { status: 'not_found' };
  }

  const nodes = tree.map((node) => mapNode(node));
  const role = extractNodeRole(nodes, input.userId);
  if (!role || !hasNodeRole(role, 'viewer')) {
    return { status: 'forbidden' };
  }

  const mappedLeaf = nodes[nodes.length - 1]!;
  const docRow = await database
    .selectFrom('documents')
    .select(['content'])
    .where('id', '=', input.pageId)
    .where('workspace_id', '=', input.workspaceId)
    .executeTakeFirst();

  const childRows = await database
    .selectFrom('nodes')
    .select(['id'])
    .where('workspace_id', '=', input.workspaceId)
    .where('parent_id', '=', input.pageId)
    .where('root_id', '=', leaf.root_id)
    .where('type', '=', 'page')
    .orderBy('id', 'asc')
    .execute();

  const rootNode = nodes.find((n) => n.id === leaf.root_id);
  const spaceName =
    rootNode && rootNode.type === 'space' && rootNode.name.trim().length > 0
      ? rootNode.name.trim()
      : 'Untitled Space';

  return {
    status: 'ok',
    page: {
      id: leaf.id,
      title: getPageTitle(mappedLeaf),
      spaceId: leaf.root_id,
      spaceName,
      parentId: leaf.parent_id,
      text: extractDocumentPlainText(docRow?.content, input.pageId),
      childPageIds: childRows.map((row) => row.id),
      createdAt: leaf.created_at.toISOString(),
      updatedAt: leaf.updated_at ? leaf.updated_at.toISOString() : null,
    },
  };
};

export const listAccessiblePageFiles = async (input: {
  workspaceId: string;
  userId: string;
  pageId: string;
}): Promise<PageFilesResult> => {
  const tree = await fetchNodeTree(input.pageId);
  if (tree.length === 0) {
    return { status: 'not_found' };
  }

  const leaf = tree[tree.length - 1]!;
  if (
    leaf.id !== input.pageId ||
    leaf.workspace_id !== input.workspaceId ||
    leaf.type !== 'page'
  ) {
    return { status: 'not_found' };
  }

  const nodes = tree.map((node) => mapNode(node));
  const role = extractNodeRole(nodes, input.userId);
  if (!role || !hasNodeRole(role, 'viewer')) {
    return { status: 'forbidden' };
  }

  const rows = await database
    .selectFrom('nodes')
    .innerJoin('uploads', 'uploads.file_id', 'nodes.id')
    .selectAll('nodes')
    .where('nodes.workspace_id', '=', input.workspaceId)
    .where('nodes.type', '=', 'file')
    .where('nodes.parent_id', '=', input.pageId)
    .where('nodes.root_id', '=', leaf.root_id)
    .where('uploads.uploaded_at', 'is not', null)
    .orderBy('nodes.id', 'asc')
    .execute();

  const files: AccessibleFileSummary[] = [];
  for (const row of rows) {
    const mapped = mapNode(row);
    if (mapped.type !== 'file' || mapped.status !== FileStatus.Ready) {
      continue;
    }

    files.push({
      id: mapped.id,
      name: mapped.name,
      originalName: mapped.originalName,
      subtype: mapped.subtype,
      mimeType: mapped.mimeType,
      extension: mapped.extension,
      size: mapped.size,
      createdAt: row.created_at.toISOString(),
    });
  }

  return { status: 'ok', files };
};

export const downloadAccessibleFile = async (input: {
  workspaceId: string;
  userId: string;
  fileId: string;
}): Promise<FileDownloadResult> => {
  const tree = await fetchNodeTree(input.fileId);
  if (tree.length === 0) {
    return { status: 'not_found' };
  }

  const leaf = tree[tree.length - 1]!;
  if (
    leaf.id !== input.fileId ||
    leaf.workspace_id !== input.workspaceId ||
    leaf.type !== 'file'
  ) {
    return { status: 'not_found' };
  }

  const nodes = tree.map((node) => mapNode(node));
  const file = nodes[nodes.length - 1]!;
  if (file.type !== 'file' || file.status !== FileStatus.Ready) {
    return { status: 'not_found' };
  }

  const role = extractNodeRole(nodes, input.userId);
  if (!role || !hasNodeRole(role, 'viewer')) {
    return { status: 'forbidden' };
  }

  const upload = await database
    .selectFrom('uploads')
    .selectAll()
    .where('file_id', '=', input.fileId)
    .where('uploaded_at', 'is not', null)
    .executeTakeFirst();

  if (!upload || !upload.uploaded_at) {
    return { status: 'not_found' };
  }

  try {
    const { stream, contentType } = await storage.download(upload.path);
    return {
      status: 'ok',
      stream,
      contentType: contentType ?? file.mimeType ?? 'application/octet-stream',
      filename: file.originalName || file.name || file.id,
      size: file.size,
    };
  } catch {
    return { status: 'not_found' };
  }
};
