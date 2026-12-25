import { cloneDeep } from 'lodash-es';
import { sql } from 'kysely';

import {
  extractNodeRole,
  generateId,
  getNodeModel,
  hasNodeRole,
  IdType,
  type NodeAttributes,
} from '@colanode/core';
import { YDoc } from '@colanode/crdt';
import { database } from '@colanode/server/data/database';
import { eventBus } from '@colanode/server/lib/event-bus';
import { mapNode } from '@colanode/server/lib/nodes';
import type { WorkspaceContext } from '@colanode/server/types/api';

const MOVABLE_TYPES = new Set(['page', 'database', 'folder', 'channel']);
const PARENT_TYPES = new Set(['space', 'page', 'folder']);

export type MoveNodeResult =
  | {
      ok: true;
      moved: boolean;
      nodeId: string;
      oldParentId: string | null;
      newParentId: string;
      oldRootId: string;
      newRootId: string;
      movedIds: string[];
    }
  | {
      ok: false;
      status: 400 | 403 | 404 | 409;
      message: string;
    };

export const moveNode = async ({
  workspace,
  nodeId,
  targetParentId,
}: {
  workspace: WorkspaceContext;
  nodeId: string;
  targetParentId: string;
}): Promise<MoveNodeResult> => {
  if (nodeId === targetParentId) {
    return { ok: false, status: 400, message: 'Cannot move a node into itself.' };
  }

  const txResult = await database.transaction().execute(async (trx) => {
    const sourceNode = await trx
      .selectFrom('nodes')
      .selectAll()
      .where('id', '=', nodeId)
      .where('workspace_id', '=', workspace.id)
      .forUpdate()
      .executeTakeFirst();

    if (!sourceNode) {
      return { ok: false as const, status: 404 as const, message: 'Node not found.' };
    }

    if (!MOVABLE_TYPES.has(sourceNode.type)) {
      return {
        ok: false as const,
        status: 400 as const,
        message: 'This node type cannot be moved.',
      };
    }

    const targetNode = await trx
      .selectFrom('nodes')
      .selectAll()
      .where('id', '=', targetParentId)
      .where('workspace_id', '=', workspace.id)
      .forUpdate()
      .executeTakeFirst();

    if (!targetNode) {
      return {
        ok: false as const,
        status: 404 as const,
        message: 'Target destination not found.',
      };
    }

    if (!PARENT_TYPES.has(targetNode.type)) {
      return {
        ok: false as const,
        status: 400 as const,
        message: 'Target destination cannot hold moved items.',
      };
    }

    if (sourceNode.type === 'channel' && targetNode.type !== 'space') {
      return {
        ok: false as const,
        status: 400 as const,
        message: 'Channels can only be moved to a Space root.',
      };
    }

    // Fetch ancestor trees for permission checks (inside transaction)
    const sourceTree = await trx
      .selectFrom('nodes')
      .selectAll()
      .innerJoin('node_paths', 'nodes.id', 'node_paths.ancestor_id')
      .where('node_paths.descendant_id', '=', nodeId)
      .orderBy('node_paths.level', 'desc')
      .execute();

    const targetTree = await trx
      .selectFrom('nodes')
      .selectAll()
      .innerJoin('node_paths', 'nodes.id', 'node_paths.ancestor_id')
      .where('node_paths.descendant_id', '=', targetParentId)
      .orderBy('node_paths.level', 'desc')
      .execute();

    const sourceRole = extractNodeRole(sourceTree.map(mapNode), workspace.user.id);
    const targetRole = extractNodeRole(targetTree.map(mapNode), workspace.user.id);

    if (!sourceRole || !hasNodeRole(sourceRole, 'editor')) {
      return {
        ok: false as const,
        status: 403 as const,
        message: 'You do not have permission to move this item.',
      };
    }

    if (!targetRole || !hasNodeRole(targetRole, 'editor')) {
      return {
        ok: false as const,
        status: 403 as const,
        message: 'You do not have permission to move items to the target destination.',
      };
    }

    // Prevent privilege escalation: moving an item to a different Space requires admin on the source
    if (sourceNode.root_id !== targetNode.root_id && !hasNodeRole(sourceRole, 'admin')) {
      return {
        ok: false as const,
        status: 403 as const,
        message: 'Only Space admins can move items to a different Space.',
      };
    }

    if (sourceNode.parent_id === targetParentId) {
      return {
        ok: true as const,
        moved: false,
        nodeId,
        oldParentId: sourceNode.parent_id,
        newParentId: targetParentId,
        oldRootId: sourceNode.root_id,
        newRootId: targetNode.root_id,
        movedIds: [nodeId],
        updatedDocIds: [] as string[],
      };
    }

    // Cycle check: targetParentId must not be inside sourceNode's subtree
    const cycleRow = await trx
      .selectFrom('node_paths')
      .select('descendant_id')
      .where('ancestor_id', '=', nodeId)
      .where('descendant_id', '=', targetParentId)
      .executeTakeFirst();

    if (cycleRow) {
      return {
        ok: false as const,
        status: 400 as const,
        message: 'Cannot move an item into itself or one of its descendants.',
      };
    }

    // Collect full subtree rows (self + all descendants)
    const subtreeRows = await trx
      .selectFrom('node_paths')
      .select(['descendant_id', 'level'])
      .where('ancestor_id', '=', nodeId)
      .orderBy('level', 'asc')
      .execute();

    const movedIds = subtreeRows.map((row) => row.descendant_id);
    const descendantIds = movedIds.filter((id) => id !== nodeId);
    const oldRootId = sourceNode.root_id;
    const newRootId = targetNode.root_id;
    const isCrossSpace = oldRootId !== newRootId;
    const now = new Date();

    // Update sourceNode Yjs state with new parentId
    const sourceUpdates = await trx
      .selectFrom('node_updates')
      .selectAll()
      .where('node_id', '=', nodeId)
      .orderBy('id', 'desc')
      .execute();

    const sourceYdoc = new YDoc();
    for (const row of sourceUpdates) {
      sourceYdoc.applyUpdate(row.data);
    }

    const currentAttrs = sourceYdoc.getObject<NodeAttributes>();
    if (!('parentId' in currentAttrs)) {
      return {
        ok: false as const,
        status: 400 as const,
        message: 'This item does not support changing parent.',
      };
    }

    const nextAttrs = cloneDeep(currentAttrs) as NodeAttributes & { parentId: string };
    nextAttrs.parentId = targetParentId;

    const model = getNodeModel(sourceNode.type);
    const stateUpdate = sourceYdoc.update(model.attributesSchema, nextAttrs);
    if (!stateUpdate) {
      return {
        ok: false as const,
        status: 409 as const,
        message: 'Failed to generate node update.',
      };
    }

    const mergedAttrs = sourceYdoc.getObject<NodeAttributes>();

    // Insert new node_update for sourceNode (new revision under newRootId)
    const createdNodeUpdate = await trx
      .insertInto('node_updates')
      .returningAll()
      .values({
        id: generateId(IdType.Update),
        node_id: nodeId,
        root_id: newRootId,
        workspace_id: workspace.id,
        data: stateUpdate,
        created_at: now,
        created_by: workspace.user.id,
      })
      .executeTakeFirst();

    if (!createdNodeUpdate) {
      throw new Error('Failed to insert node update for move');
    }

    // Update sourceNode row
    const updatedSource = await trx
      .updateTable('nodes')
      .set({
        attributes: JSON.stringify(mergedAttrs),
        root_id: newRootId,
        updated_at: now,
        updated_by: workspace.user.id,
        revision: createdNodeUpdate.revision,
      })
      .where('id', '=', nodeId)
      .where('revision', '=', sourceNode.revision)
      .executeTakeFirst();

    if (!updatedSource || Number(updatedSource.numUpdatedRows) === 0) {
      return {
        ok: false as const,
        status: 409 as const,
        message: 'Concurrent modification detected. Please retry.',
      };
    }

    // Rebuild node_paths for the entire moved subtree
    // Step 1: Delete paths connecting old strict ancestors of sourceNode to any node in the subtree
    await sql`
      DELETE FROM node_paths
      WHERE descendant_id IN (
        SELECT descendant_id FROM node_paths WHERE ancestor_id = ${nodeId}
      )
      AND ancestor_id IN (
        SELECT ancestor_id FROM node_paths WHERE descendant_id = ${nodeId} AND ancestor_id <> ${nodeId}
      )
    `.execute(trx);

    // Step 2: Insert paths connecting all ancestors of targetParentId (including targetParentId itself)
    // to every node in the moved subtree
    await sql`
      INSERT INTO node_paths (ancestor_id, descendant_id, workspace_id, level)
      SELECT anc.ancestor_id, desc_p.descendant_id, ${workspace.id}, anc.level + 1 + desc_p.level
      FROM node_paths AS anc
      CROSS JOIN node_paths AS desc_p
      WHERE anc.descendant_id = ${targetParentId}
        AND desc_p.ancestor_id = ${nodeId}
    `.execute(trx);

    const updatedDocIds: string[] = [];

    // Cross-Space: move root_id across ALL 7 root_id tables and emit fresh state snapshots
    // so Space B clients with higher cursors immediately sync the entire subtree.
    if (isCrossSpace) {
      await trx
        .updateTable('nodes')
        .set({ root_id: newRootId })
        .where('id', 'in', movedIds)
        .execute();

      await trx
        .updateTable('node_updates')
        .set({ root_id: newRootId })
        .where('node_id', 'in', movedIds)
        .execute();

      await trx
        .updateTable('node_interactions')
        .set({ root_id: newRootId })
        .where('node_id', 'in', movedIds)
        .execute();

      await trx
        .updateTable('node_reactions')
        .set({ root_id: newRootId })
        .where('node_id', 'in', movedIds)
        .execute();

      await trx
        .updateTable('node_tombstones')
        .set({ root_id: newRootId })
        .where('id', 'in', movedIds)
        .execute();

      await trx
        .updateTable('document_updates')
        .set({ root_id: newRootId })
        .where('document_id', 'in', movedIds)
        .execute();

      await trx
        .updateTable('uploads')
        .set({ root_id: newRootId })
        .where('file_id', 'in', movedIds)
        .execute();

      // Re-emit full Yjs state snapshot for each descendant so Space B clients sync past cursor
      for (const descId of descendantIds) {
        const descUpdates = await trx
          .selectFrom('node_updates')
          .select('data')
          .where('node_id', '=', descId)
          .orderBy('id', 'asc')
          .execute();
        if (descUpdates.length === 0) {
          continue;
        }
        const descDoc = new YDoc();
        for (const u of descUpdates) {
          descDoc.applyUpdate(u.data);
        }
        const snapshot = descDoc.getState();
        const snapRow = await trx
          .insertInto('node_updates')
          .returning(['revision'])
          .values({
            id: generateId(IdType.Update),
            node_id: descId,
            root_id: newRootId,
            workspace_id: workspace.id,
            data: snapshot,
            created_at: now,
            created_by: workspace.user.id,
          })
          .executeTakeFirst();

        if (snapRow) {
          await trx
            .updateTable('nodes')
            .set({ revision: snapRow.revision })
            .where('id', '=', descId)
            .execute();
        }
      }

      // Re-emit full Yjs document snapshot for every moved node that has a document
      const docIdsRows = await trx
        .selectFrom('document_updates')
        .select('document_id')
        .distinct()
        .where('document_id', 'in', movedIds)
        .execute();

      for (const { document_id: docId } of docIdsRows) {
        const docUpdates = await trx
          .selectFrom('document_updates')
          .select('data')
          .where('document_id', '=', docId)
          .orderBy('id', 'asc')
          .execute();
        if (docUpdates.length === 0) {
          continue;
        }
        const docYdoc = new YDoc();
        for (const u of docUpdates) {
          docYdoc.applyUpdate(u.data);
        }
        const docSnapshot = docYdoc.getState();
        const snapDocRow = await trx
          .insertInto('document_updates')
          .returning(['revision'])
          .values({
            id: generateId(IdType.Update),
            document_id: docId,
            root_id: newRootId,
            workspace_id: workspace.id,
            data: docSnapshot,
            created_at: now,
            created_by: workspace.user.id,
          })
          .executeTakeFirst();

        if (snapDocRow) {
          await trx
            .updateTable('documents')
            .set({ revision: snapDocRow.revision })
            .where('id', '=', docId)
            .execute();
          updatedDocIds.push(docId);
        }
      }
    }

    return {
      ok: true as const,
      moved: true,
      nodeId,
      oldParentId: sourceNode.parent_id,
      newParentId: targetParentId,
      oldRootId,
      newRootId,
      movedIds,
      updatedDocIds,
    };
  });

  if (!txResult.ok) {
    return txResult;
  }

  if (txResult.moved) {
    for (const id of txResult.movedIds) {
      eventBus.publish({
        type: 'node.updated',
        nodeId: id,
        rootId: txResult.newRootId,
        workspaceId: workspace.id,
      });
    }

    for (const docId of txResult.updatedDocIds) {
      eventBus.publish({
        type: 'document.update.created',
        documentId: docId,
        rootId: txResult.newRootId,
        workspaceId: workspace.id,
      });
    }
  }

  return {
    ok: true,
    moved: txResult.moved,
    nodeId: txResult.nodeId,
    oldParentId: txResult.oldParentId,
    newParentId: txResult.newParentId,
    oldRootId: txResult.oldRootId,
    newRootId: txResult.newRootId,
    movedIds: txResult.movedIds,
  };
};
