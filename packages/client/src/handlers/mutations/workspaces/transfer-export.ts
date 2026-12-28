import { WorkspaceMutationHandlerBase } from '@colanode/client/handlers/mutations/workspace-mutation-handler-base';
import type { MutationHandler } from '@colanode/client/lib/types';
import {
  MutationError,
  MutationErrorCode,
  type TransferBundle,
  type TransferDocumentEntry,
  type TransferExportMutationInput,
  type TransferExportMutationOutput,
  type TransferFileEntry,
  type TransferNodeEntry,
} from '@colanode/client/mutations';
import type { FileAttributes, NodeAttributes } from '@colanode/core';

const MAX_NODES = 500;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;

const bytesToBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
};

export class TransferExportMutationHandler
  extends WorkspaceMutationHandlerBase
  implements MutationHandler<TransferExportMutationInput>
{
  async handleMutation(
    input: TransferExportMutationInput
  ): Promise<TransferExportMutationOutput> {
    const workspace = this.getWorkspace(input.userId);

    const allRows = await workspace.database
      .selectFrom('nodes')
      .selectAll()
      .execute();

    const byId = new Map<string, (typeof allRows)[number]>();
    const childrenByParent = new Map<string, (typeof allRows)[number][]>();
    for (const row of allRows) {
      byId.set(row.id, row);
      if (row.parent_id) {
        const list = childrenByParent.get(row.parent_id) ?? [];
        list.push(row);
        childrenByParent.set(row.parent_id, list);
      }
    }

    const rootRow = byId.get(input.nodeId);
    if (!rootRow) {
      throw new MutationError(MutationErrorCode.NodeNotFound, 'Node not found.');
    }

    const rootAttrs = JSON.parse(rootRow.attributes) as NodeAttributes;
    if (rootAttrs.type !== 'page' && rootAttrs.type !== 'folder') {
      throw new MutationError(
        MutationErrorCode.Unknown,
        'Only pages and folders can be exported for transfer.'
      );
    }

    // Breadth-first walk ensures parents always appear before children
    const nodes: TransferNodeEntry[] = [];
    const fileRows: Array<{ id: string; parentId: string; attrs: FileAttributes }> = [];
    const queue: Array<(typeof allRows)[number]> = [rootRow];

    while (queue.length > 0) {
      const current = queue.shift()!;
      const attrs = JSON.parse(current.attributes) as NodeAttributes;

      if (attrs.type === 'page' || attrs.type === 'folder') {
        if (nodes.length >= MAX_NODES) {
          throw new MutationError(
            MutationErrorCode.Unknown,
            `Transfer limit exceeded (max ${MAX_NODES} pages/folders).`
          );
        }
        nodes.push({
          id: current.id,
          parentId: current.id === rootRow.id ? null : current.parent_id,
          type: attrs.type,
          name: attrs.name,
          avatar: attrs.avatar ?? null,
        });

        const children = (childrenByParent.get(current.id) ?? []).sort((a, b) =>
          a.id.localeCompare(b.id)
        );
        for (const child of children) {
          const cAttrs = JSON.parse(child.attributes) as NodeAttributes;
          if (cAttrs.type === 'page' || cAttrs.type === 'folder') {
            queue.push(child);
          } else if (cAttrs.type === 'file') {
            fileRows.push({
              id: child.id,
              parentId: current.id,
              attrs: cAttrs,
            });
          }
        }
      }
    }

    const nodeIds = nodes.map((n) => n.id);
    const docRows = await workspace.database
      .selectFrom('documents')
      .selectAll()
      .where('id', 'in', nodeIds)
      .execute();

    const documents: TransferDocumentEntry[] = docRows.map((doc) => ({
      nodeId: doc.id,
      content: JSON.parse(doc.content),
    }));

    const files: TransferFileEntry[] = [];
    let totalBytes = 0;
    let skippedFiles = 0;

    for (const f of fileRows) {
      if (totalBytes + f.attrs.size > MAX_TOTAL_BYTES) {
        skippedFiles += 1;
        continue;
      }
      const bytes = await workspace.files.readFileBytes(f.id);
      if (!bytes) {
        skippedFiles += 1;
        continue;
      }
      totalBytes += bytes.byteLength;
      files.push({
        id: f.id,
        parentId: f.parentId,
        name: f.attrs.name,
        originalName: f.attrs.originalName,
        mimeType: f.attrs.mimeType,
        extension: f.attrs.extension,
        subtype: f.attrs.subtype,
        size: bytes.byteLength,
        dataBase64: bytesToBase64(bytes),
      });
    }

    const safeName = (rootAttrs.name || 'page')
      .replace(/[^a-zA-Z0-9一-鿿._-]+/g, '_')
      .slice(0, 60);

    const bundle: TransferBundle = {
      format: 'colanode-transfer',
      version: 1,
      exportedAt: new Date().toISOString(),
      sourceWorkspaceId: workspace.workspaceId,
      rootName: rootAttrs.name,
      nodes,
      documents,
      files,
    };

    return {
      filename: `${safeName}.colanode.json`,
      bundle,
      skippedFiles,
    };
  }
}
