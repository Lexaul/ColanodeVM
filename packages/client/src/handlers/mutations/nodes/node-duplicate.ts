import { WorkspaceMutationHandlerBase } from '@colanode/client/handlers/mutations/workspace-mutation-handler-base';
import type { MutationHandler } from '@colanode/client/lib/types';
import {
  MutationError,
  MutationErrorCode,
  type NodeDuplicateMutationInput,
  type NodeDuplicateMutationOutput,
} from '@colanode/client/mutations';
import {
  type Block,
  generateId,
  IdType,
  type PageAttributes,
  type RichTextContent,
  richTextContentSchema,
} from '@colanode/core';
import { YDoc } from '@colanode/crdt';

const NODE_REF_BLOCK_TYPES = new Set(['page', 'folder', 'database']);

const remapBlocks = (
  sourcePageId: string,
  targetPageId: string,
  blocks: Record<string, Block>,
  fileIdMap: Map<string, string>
): Record<string, Block> => {
  const idMap = new Map<string, string>();
  for (const [oldId, block] of Object.entries(blocks)) {
    if (block.type === 'file') {
      const clonedFileId = fileIdMap.get(oldId);
      if (clonedFileId) {
        idMap.set(oldId, clonedFileId);
      }
      // If cloning failed, skip adding to nextBlocks rather than leaving a broken ID
      continue;
    }

    if (NODE_REF_BLOCK_TYPES.has(block.type)) {
      // Preserve referenced node IDs (e.g. embedded databases / child links)
      idMap.set(oldId, oldId);
      continue;
    }

    idMap.set(oldId, generateId(IdType.Block));
  }

  const nextBlocks: Record<string, Block> = {};
  for (const [oldId, block] of Object.entries(blocks)) {
    const newId = idMap.get(oldId);
    if (!newId) {
      continue;
    }

    const newParentId =
      block.parentId === sourcePageId
        ? targetPageId
        : (idMap.get(block.parentId) ?? targetPageId);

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

  return nextBlocks;
};

export class NodeDuplicateMutationHandler
  extends WorkspaceMutationHandlerBase
  implements MutationHandler<NodeDuplicateMutationInput>
{
  async handleMutation(
    input: NodeDuplicateMutationInput
  ): Promise<NodeDuplicateMutationOutput> {
    const workspace = this.getWorkspace(input.userId);

    const sourceNode = await workspace.database
      .selectFrom('nodes')
      .selectAll()
      .where('id', '=', input.nodeId)
      .executeTakeFirst();

    if (!sourceNode) {
      throw new MutationError(
        MutationErrorCode.NodeNotFound,
        'Page not found.'
      );
    }

    const sourceAttrs = JSON.parse(sourceNode.attributes) as PageAttributes;
    if (sourceAttrs.type !== 'page') {
      throw new MutationError(
        MutationErrorCode.Unknown,
        'Only pages can be duplicated right now.'
      );
    }

    const targetParentId = input.targetParentId ?? sourceNode.parent_id;
    if (!targetParentId) {
      throw new MutationError(
        MutationErrorCode.Unknown,
        'Target parent is required.'
      );
    }

    const isSameParent = targetParentId === sourceNode.parent_id;
    const newPageId = generateId(IdType.Page);
    const newAttrs: PageAttributes = {
      type: 'page',
      name: isSameParent ? `${sourceAttrs.name} (copy)` : sourceAttrs.name,
      avatar: sourceAttrs.avatar ?? null,
      parentId: targetParentId,
    };

    const createdNode = await workspace.nodes.insertNode(newPageId, newAttrs);

    // Clone rich-text document blocks AND embedded file/image nodes
    const sourceDoc = await workspace.database
      .selectFrom('documents')
      .selectAll()
      .where('id', '=', sourceNode.id)
      .executeTakeFirst();

    if (sourceDoc) {
      const parsed = JSON.parse(sourceDoc.content) as Partial<RichTextContent>;
      if (parsed.type === 'rich_text' && parsed.blocks) {
        const fileIdMap = new Map<string, string>();
        const uniqueFileIds = new Set<string>();
        for (const [blockId, block] of Object.entries(parsed.blocks)) {
          if (block.type === 'file') {
            uniqueFileIds.add(blockId);
          }
        }

        for (const oldFileId of uniqueFileIds) {
          try {
            const clonedId = await workspace.files.cloneFile(
              oldFileId,
              newPageId
            );
            if (clonedId) {
              fileIdMap.set(oldFileId, clonedId);
            }
          } catch (error) {
            console.warn(
              `Failed to clone file ${oldFileId} for duplicated page ${newPageId}`,
              error
            );
          }
        }

        const nextContent: RichTextContent = {
          type: 'rich_text',
          blocks: remapBlocks(
            sourceNode.id,
            newPageId,
            parsed.blocks,
            fileIdMap
          ),
        };
        const ydoc = new YDoc();
        const docUpdate = ydoc.update(richTextContentSchema, nextContent);
        if (docUpdate) {
          await workspace.documents.updateDocument(newPageId, docUpdate);
        }
      }
    }

    return {
      id: newPageId,
      rootId: createdNode.rootId,
    };
  }
}
