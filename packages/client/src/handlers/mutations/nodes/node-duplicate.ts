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

const remapBlocks = (
  sourcePageId: string,
  targetPageId: string,
  blocks: Record<string, Block>
): Record<string, Block> => {
  const idMap = new Map<string, string>();
  for (const oldId of Object.keys(blocks)) {
    idMap.set(oldId, generateId(IdType.Block));
  }

  const nextBlocks: Record<string, Block> = {};
  for (const [oldId, block] of Object.entries(blocks)) {
    const newId = idMap.get(oldId)!;
    const newParentId =
      block.parentId === sourcePageId
        ? targetPageId
        : (idMap.get(block.parentId) ?? targetPageId);

    nextBlocks[newId] = {
      ...block,
      id: newId,
      parentId: newParentId,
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

    // Clone rich-text document blocks with fresh block IDs
    const sourceDoc = await workspace.database
      .selectFrom('documents')
      .selectAll()
      .where('id', '=', sourceNode.id)
      .executeTakeFirst();

    if (sourceDoc) {
      const parsed = JSON.parse(sourceDoc.content) as Partial<RichTextContent>;
      if (parsed.type === 'rich_text' && parsed.blocks) {
        const nextContent: RichTextContent = {
          type: 'rich_text',
          blocks: remapBlocks(sourceNode.id, newPageId, parsed.blocks),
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
