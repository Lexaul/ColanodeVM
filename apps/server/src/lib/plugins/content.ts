import type { Readable } from 'node:stream';

import { sql } from 'kysely';

import {
  type Block,
  type DocumentContent,
  extractNodeRole,
  type FileAttributes,
  FileStatus,
  type FileSubtype,
  generateId,
  hasNodeRole,
  IdType,
  type Node,
  type NodeAttributes,
  type RichTextContent,
  richTextContentSchema,
} from '@colanode/core';
import { database } from '@colanode/server/data/database';
import { createDocument } from '@colanode/server/lib/documents';
import {
  createNode,
  fetchNodeTree,
  mapNode,
} from '@colanode/server/lib/nodes';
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
  avatar?: string | null;
  text: string;
  childPageIds: string[];
  content?: DocumentContent | null;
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
  includeRawBlocks?: boolean;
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

  const rawAvatar =
    mappedLeaf.type === 'page' && typeof mappedLeaf.avatar === 'string'
      ? mappedLeaf.avatar
      : null;

  return {
    status: 'ok',
    page: {
      id: leaf.id,
      title: getPageTitle(mappedLeaf),
      spaceId: leaf.root_id,
      spaceName,
      parentId: leaf.parent_id,
      ...(input.includeRawBlocks
        ? {
            avatar: rawAvatar,
            content: (docRow?.content as DocumentContent | null) ?? null,
          }
        : {}),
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

const MAX_PLUGIN_UPLOAD_BYTES = 15 * 1024 * 1024;

const buildRichTextFromPlainText = (
  pageId: string,
  text: string
): RichTextContent => {
  const lines = text.split(/\r?\n/);
  const blocks: Record<string, Block> = {};

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? '';
    const blockId = generateId(IdType.Block);
    const index = `a${i.toString(36).padStart(4, '0')}`;
    const taskMatch = /^\s*(?:[-*+]\s*)?\[([ xX])\]\s+(.*)$/.exec(rawLine);

    if (taskMatch) {
      const checked = taskMatch[1]?.toLowerCase() === 'x';
      const body = taskMatch[2] ?? '';
      blocks[blockId] = {
        id: blockId,
        type: 'taskItem',
        parentId: pageId,
        index,
        attrs: { checked },
        content: body.length > 0 ? [{ type: 'text', text: body }] : [],
      };
    } else {
      blocks[blockId] = {
        id: blockId,
        type: 'paragraph',
        parentId: pageId,
        index,
        content: rawLine.length > 0 ? [{ type: 'text', text: rawLine }] : [],
      };
    }
  }

  return {
    type: 'rich_text',
    blocks,
  };
};

export interface CreatedPluginPage {
  id: string;
  type: 'page' | 'folder';
  title: string;
  spaceId: string;
  spaceName: string;
  parentId: string;
  createdAt: string;
}

export type CreatePluginPageResult =
  | { status: 'ok'; page: CreatedPluginPage }
  | { status: 'not_found' }
  | { status: 'forbidden' }
  | { status: 'invalid'; message: string };

export const createAccessiblePage = async (input: {
  workspaceId: string;
  userId: string;
  parentId: string;
  title: string;
  type?: 'page' | 'folder';
  avatar?: string | null;
  text?: string;
  content?: unknown;
}): Promise<CreatePluginPageResult> => {
  const tree = await fetchNodeTree(input.parentId);
  if (tree.length === 0) {
    return { status: 'not_found' };
  }

  const parentLeaf = tree[tree.length - 1]!;
  if (
    parentLeaf.id !== input.parentId ||
    parentLeaf.workspace_id !== input.workspaceId
  ) {
    return { status: 'not_found' };
  }

  if (
    parentLeaf.type !== 'space' &&
    parentLeaf.type !== 'folder' &&
    parentLeaf.type !== 'page'
  ) {
    return {
      status: 'invalid',
      message: 'Parent node must be a space, folder, or page.',
    };
  }

  const nodes = tree.map((node) => mapNode(node));
  const role = extractNodeRole(nodes, input.userId);
  if (!role || !hasNodeRole(role, 'editor')) {
    return { status: 'forbidden' };
  }

  const nodeType = input.type === 'folder' ? 'folder' : 'page';
  const nodeId = generateId(
    nodeType === 'folder' ? IdType.Folder : IdType.Page
  );
  const cleanTitle = input.title.trim() || 'Untitled';
  const cleanAvatar =
    typeof input.avatar === 'string' && input.avatar.trim().length > 0
      ? input.avatar.trim()
      : null;

  let validatedContent: RichTextContent | null = null;
  if (nodeType === 'page' && input.content !== undefined && input.content !== null) {
    const parsed = richTextContentSchema.safeParse(input.content);
    if (!parsed.success) {
      return {
        status: 'invalid',
        message: 'Invalid rich_text document content payload.',
      };
    }
    validatedContent = parsed.data;
  } else if (
    nodeType === 'page' &&
    typeof input.text === 'string' &&
    input.text.length > 0
  ) {
    validatedContent = buildRichTextFromPlainText(nodeId, input.text);
  }

  const attributes: NodeAttributes =
    nodeType === 'folder'
      ? {
          type: 'folder',
          name: cleanTitle,
          avatar: cleanAvatar,
          parentId: input.parentId,
        }
      : {
          type: 'page',
          name: cleanTitle,
          avatar: cleanAvatar,
          parentId: input.parentId,
        };

  const created = await createNode({
    nodeId,
    rootId: parentLeaf.root_id,
    attributes,
    userId: input.userId,
    workspaceId: input.workspaceId,
  });

  if (!created) {
    return {
      status: 'invalid',
      message: 'Failed to create node.',
    };
  }

  if (nodeType === 'page' && validatedContent) {
    await createDocument({
      nodeId,
      content: validatedContent,
      userId: input.userId,
      workspaceId: input.workspaceId,
    });
  }

  const rootNode = nodes.find((n) => n.id === parentLeaf.root_id);
  const spaceName =
    rootNode && rootNode.type === 'space' && rootNode.name.trim().length > 0
      ? rootNode.name.trim()
      : 'Untitled Space';

  return {
    status: 'ok',
    page: {
      id: nodeId,
      type: nodeType,
      title: cleanTitle,
      spaceId: parentLeaf.root_id,
      spaceName,
      parentId: input.parentId,
      createdAt: new Date().toISOString(),
    },
  };
};

export type CreatePluginDocumentResult =
  | { status: 'ok' }
  | { status: 'not_found' }
  | { status: 'forbidden' }
  | { status: 'conflict' }
  | { status: 'invalid'; message: string };

export const createAccessiblePageDocument = async (input: {
  workspaceId: string;
  userId: string;
  pageId: string;
  content: unknown;
}): Promise<CreatePluginDocumentResult> => {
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
  if (!role || !hasNodeRole(role, 'editor')) {
    return { status: 'forbidden' };
  }

  const existingDoc = await database
    .selectFrom('documents')
    .select(['id'])
    .where('id', '=', input.pageId)
    .where('workspace_id', '=', input.workspaceId)
    .executeTakeFirst();

  if (existingDoc) {
    return { status: 'conflict' };
  }

  const parsed = richTextContentSchema.safeParse(input.content);
  if (!parsed.success) {
    return {
      status: 'invalid',
      message: 'Invalid rich_text document content payload.',
    };
  }

  const created = await createDocument({
    nodeId: input.pageId,
    content: parsed.data,
    userId: input.userId,
    workspaceId: input.workspaceId,
  });

  if (!created) {
    return { status: 'invalid', message: 'Failed to create document.' };
  }

  return { status: 'ok' };
};

export interface UploadedPluginFile {
  id: string;
  name: string;
  originalName: string;
  parentId: string;
  spaceId: string;
  mimeType: string;
  subtype: FileSubtype;
  extension: string;
  size: number;
  status: number;
}

export type UploadPluginFileResult =
  | { status: 'ok'; file: UploadedPluginFile }
  | { status: 'not_found' }
  | { status: 'forbidden' }
  | { status: 'limit_exceeded'; message: string }
  | { status: 'invalid'; message: string };

const sanitizeFileExtension = (raw: string): string => {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) {
    return '';
  }
  const withDot = trimmed.startsWith('.') ? trimmed : `.${trimmed}`;
  if (!/^\.[a-z0-9]{1,12}$/.test(withDot)) {
    return '';
  }
  return withDot;
};

const normalizeFileSubtype = (raw: string, mimeType: string): FileSubtype => {
  if (
    raw === 'image' ||
    raw === 'video' ||
    raw === 'audio' ||
    raw === 'pdf' ||
    raw === 'other'
  ) {
    return raw;
  }
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'audio';
  if (mimeType === 'application/pdf') return 'pdf';
  return 'other';
};

export const uploadAccessibleFile = async (input: {
  workspaceId: string;
  userId: string;
  parentId: string;
  name: string;
  originalName?: string;
  mimeType: string;
  extension?: string;
  subtype?: string;
  dataBase64: string;
}): Promise<UploadPluginFileResult> => {
  const tree = await fetchNodeTree(input.parentId);
  if (tree.length === 0) {
    return { status: 'not_found' };
  }

  const parentLeaf = tree[tree.length - 1]!;
  if (
    parentLeaf.id !== input.parentId ||
    parentLeaf.workspace_id !== input.workspaceId
  ) {
    return { status: 'not_found' };
  }

  if (
    parentLeaf.type !== 'page' &&
    parentLeaf.type !== 'folder' &&
    parentLeaf.type !== 'space'
  ) {
    return {
      status: 'invalid',
      message: 'Parent node must be a page, folder, or space.',
    };
  }

  const nodes = tree.map((node) => mapNode(node));
  const role = extractNodeRole(nodes, input.userId);
  if (!role || !hasNodeRole(role, 'editor')) {
    return { status: 'forbidden' };
  }

  let buffer: Buffer;
  try {
    buffer = Buffer.from(input.dataBase64, 'base64');
  } catch {
    return { status: 'invalid', message: 'Invalid base64 file payload.' };
  }

  if (buffer.byteLength === 0) {
    return { status: 'invalid', message: 'File payload cannot be empty.' };
  }

  if (buffer.byteLength > MAX_PLUGIN_UPLOAD_BYTES) {
    return {
      status: 'limit_exceeded',
      message: 'File exceeds the 15 MB plugin upload limit.',
    };
  }

  const userRow = await database
    .selectFrom('users')
    .select(['max_file_size', 'storage_limit'])
    .where('id', '=', input.userId)
    .where('workspace_id', '=', input.workspaceId)
    .executeTakeFirst();

  if (userRow?.max_file_size) {
    const maxAllowed = BigInt(userRow.max_file_size);
    if (maxAllowed > 0n && BigInt(buffer.byteLength) > maxAllowed) {
      return {
        status: 'limit_exceeded',
        message: 'File exceeds the maximum allowed size for this user.',
      };
    }
  }

  if (userRow?.storage_limit) {
    const storageLimit = BigInt(userRow.storage_limit);
    if (storageLimit > 0n) {
      const usageRow = await database
        .selectFrom('uploads')
        .select(sql<string>`COALESCE(SUM(size), 0)`.as('total'))
        .where('workspace_id', '=', input.workspaceId)
        .where('created_by', '=', input.userId)
        .where('uploaded_at', 'is not', null)
        .executeTakeFirst();
      const currentUsage = BigInt(usageRow?.total ?? '0');
      if (currentUsage + BigInt(buffer.byteLength) > storageLimit) {
        return {
          status: 'limit_exceeded',
          message: 'Storage limit exceeded for this user.',
        };
      }
    }
  }

  const fileId = generateId(IdType.File);
  const version = generateId(IdType.Version);
  const cleanName = input.name.trim() || 'file';
  const cleanOriginal = (input.originalName ?? cleanName).trim() || cleanName;
  const cleanMime = input.mimeType.trim() || 'application/octet-stream';
  const cleanExt = sanitizeFileExtension(input.extension ?? '');
  const subtype = normalizeFileSubtype(input.subtype ?? '', cleanMime);
  const storagePath = `files/${input.workspaceId}/${fileId}_${version}${cleanExt}`;

  await storage.upload(
    storagePath,
    buffer,
    cleanMime,
    BigInt(buffer.byteLength)
  );

  const fileAttributes: FileAttributes = {
    type: 'file',
    subtype,
    parentId: input.parentId,
    name: cleanName,
    originalName: cleanOriginal,
    mimeType: cleanMime,
    extension: cleanExt,
    size: buffer.byteLength,
    version,
    status: FileStatus.Ready,
  };

  const created = await createNode({
    nodeId: fileId,
    rootId: parentLeaf.root_id,
    attributes: fileAttributes,
    userId: input.userId,
    workspaceId: input.workspaceId,
  });

  if (!created) {
    try {
      await storage.delete(storagePath);
    } catch {
      // Ignore cleanup error
    }
    return { status: 'invalid', message: 'Failed to create file node.' };
  }

  await database
    .insertInto('uploads')
    .values({
      file_id: fileId,
      upload_id: generateId(IdType.Upload),
      workspace_id: input.workspaceId,
      root_id: parentLeaf.root_id,
      mime_type: cleanMime,
      size: buffer.byteLength,
      path: storagePath,
      version_id: version,
      created_at: new Date(),
      created_by: input.userId,
      uploaded_at: new Date(),
    })
    .execute();

  return {
    status: 'ok',
    file: {
      id: fileId,
      name: cleanName,
      originalName: cleanOriginal,
      parentId: input.parentId,
      spaceId: parentLeaf.root_id,
      mimeType: cleanMime,
      subtype,
      extension: cleanExt,
      size: buffer.byteLength,
      status: FileStatus.Ready,
    },
  };
};
