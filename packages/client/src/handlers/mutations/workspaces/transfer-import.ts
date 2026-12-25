import { WorkspaceMutationHandlerBase } from '@colanode/client/handlers/mutations/workspace-mutation-handler-base';
import type { MutationHandler } from '@colanode/client/lib/types';
import {
  MutationError,
  MutationErrorCode,
  type TransferBundle,
  type TransferImportMutationInput,
  type TransferImportMutationOutput,
} from '@colanode/client/mutations';
import {
  type Block,
  type FileAttributes,
  generateId,
  IdType,
  type RichTextContent,
  richTextContentSchema,
} from '@colanode/core';
import { YDoc } from '@colanode/crdt';

const base64ToBytes = (b64: string): Uint8Array => {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
};

const validateBundle = (bundle: TransferBundle) => {
  if (
    !bundle ||
    bundle.format !== 'colanode-transfer' ||
    bundle.version !== 1 ||
    !Array.isArray(bundle.nodes) ||
    bundle.nodes.length === 0
  ) {
    throw new MutationError(
      MutationErrorCode.Unknown,
      'Invalid or unsupported transfer file format.'
    );
  }
  if (bundle.nodes.length > 500) {
    throw new MutationError(
      MutationErrorCode.Unknown,
      'Transfer file exceeds maximum allowed node count (500).'
    );
  }

  const seen = new Set<string>();
  for (const n of bundle.nodes) {
    if (!n.id || seen.has(n.id)) {
      throw new MutationError(
        MutationErrorCode.Unknown,
        'Transfer file contains duplicate or missing node IDs.'
      );
    }
    if (n.parentId !== null && !seen.has(n.parentId)) {
      throw new MutationError(
        MutationErrorCode.Unknown,
        'Transfer file hierarchy is invalid (parent must precede child).'
      );
    }
    seen.add(n.id);
  }
};

export class TransferImportMutationHandler
  extends WorkspaceMutationHandlerBase
  implements MutationHandler<TransferImportMutationInput>
{
  async handleMutation(
    input: TransferImportMutationInput
  ): Promise<TransferImportMutationOutput> {
    const workspace = this.getWorkspace(input.userId);
    const { bundle, targetParentId } = input;
    validateBundle(bundle);

    const nodeIdMap = new Map<string, string>();
    let rootNodeId = '';

    for (const entry of bundle.nodes) {
      const newId =
        entry.type === 'folder'
          ? generateId(IdType.Folder)
          : generateId(IdType.Page);
      nodeIdMap.set(entry.id, newId);
      const mappedParentId =
        entry.parentId === null
          ? targetParentId
          : (nodeIdMap.get(entry.parentId) ?? targetParentId);

      await workspace.nodes.insertNode(newId, {
        type: entry.type,
        name: entry.name,
        avatar: entry.avatar ?? null,
        parentId: mappedParentId,
      });

      if (!rootNodeId) {
        rootNodeId = newId;
      }
    }

    const fileIdMap = new Map<string, string>();
    let importedFiles = 0;
    let skippedFiles = 0;

    for (const file of bundle.files ?? []) {
      const mappedParentId = nodeIdMap.get(file.parentId);
      if (!mappedParentId) {
        skippedFiles += 1;
        continue;
      }
      try {
        const bytes = base64ToBytes(file.dataBase64);
        const newFileId = await workspace.files.createFileFromBytes(
          mappedParentId,
          {
            name: file.name,
            originalName: file.originalName,
            mimeType: file.mimeType,
            extension: file.extension,
            subtype: file.subtype as FileAttributes['subtype'],
          },
          bytes
        );
        fileIdMap.set(file.id, newFileId);
        importedFiles += 1;
      } catch {
        skippedFiles += 1;
      }
    }

    for (const doc of bundle.documents ?? []) {
      const newPageId = nodeIdMap.get(doc.nodeId);
      if (!newPageId) continue;

      const parsed = doc.content as Partial<RichTextContent> | null;
      if (!parsed || parsed.type !== 'rich_text' || !parsed.blocks) {
        continue;
      }

      const idMap = new Map<string, string>();
      for (const [oldId, block] of Object.entries(parsed.blocks)) {
        if (block.type === 'file') {
          const mappedFile = fileIdMap.get(oldId);
          if (mappedFile) idMap.set(oldId, mappedFile);
          continue;
        }
        if (block.type === 'page' || block.type === 'folder') {
          const mappedChild = nodeIdMap.get(oldId);
          if (mappedChild) idMap.set(oldId, mappedChild);
          continue;
        }
        idMap.set(oldId, generateId(IdType.Block));
      }

      const nextBlocks: Record<string, Block> = {};
      for (const [oldId, block] of Object.entries(parsed.blocks)) {
        const newId = idMap.get(oldId);
        if (!newId) continue;
        const newParentId =
          block.parentId === doc.nodeId
            ? newPageId
            : (idMap.get(block.parentId) ?? newPageId);
        const nextAttrs =
          block.type === 'file' && block.attrs && typeof block.attrs === 'object'
            ? { ...block.attrs, id: newId }
            : block.attrs;
        nextBlocks[newId] = {
          ...block,
          id: newId,
          parentId: newParentId,
          attrs: nextAttrs,
        };
      }

      const ydoc = new YDoc();
      const docUpdate = ydoc.update(richTextContentSchema, {
        type: 'rich_text',
        blocks: nextBlocks,
      });
      if (docUpdate) {
        await workspace.documents.updateDocument(newPageId, docUpdate);
      }
    }

    return {
      rootNodeId,
      importedNodes: bundle.nodes.length,
      importedFiles,
      skippedFiles,
    };
  }
}
