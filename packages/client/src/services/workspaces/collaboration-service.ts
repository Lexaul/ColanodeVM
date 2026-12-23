import { SelectCollaboration } from '@colanode/client/databases/workspace';
import { eventBus } from '@colanode/client/lib/event-bus';
import { mapNode } from '@colanode/client/lib/mappers';
import { WorkspaceService } from '@colanode/client/services/workspaces/workspace-service';
import { SyncCollaborationData, createDebugger } from '@colanode/core';

const debug = createDebugger('desktop:service:collaboration');
const DELETE_CHUNK_SIZE = 500;

export class CollaborationService {
  private readonly workspace: WorkspaceService;
  private readonly collaborations = new Map<string, SelectCollaboration>();

  constructor(workspace: WorkspaceService) {
    this.workspace = workspace;
  }

  public async init() {
    const collaborations = await this.workspace.database
      .selectFrom('collaborations')
      .selectAll()
      .execute();

    for (const collaboration of collaborations) {
      this.collaborations.set(collaboration.node_id, collaboration);
    }
  }

  public getActiveCollaborations() {
    return Array.from(this.collaborations.values()).filter(
      (collaboration) => !collaboration.deleted_at
    );
  }

  public getCollaboration(nodeId: string) {
    return this.collaborations.get(nodeId);
  }

  public async clearRootCursors(rootId: string): Promise<void> {
    const cursorKeys = [
      `${rootId}.node.updates`,
      `${rootId}.node.interactions`,
      `${rootId}.node.reactions`,
      `${rootId}.node.tombstones`,
      `${rootId}.document.updates`,
    ];

    await this.workspace.database
      .deleteFrom('cursors')
      .where('key', 'in', cursorKeys)
      .execute();
  }

  private async cleanupRevokedRootData(rootId: string): Promise<void> {
    const deletedNodes = await this.workspace.database
      .deleteFrom('nodes')
      .returningAll()
      .where('root_id', '=', rootId)
      .execute();

    await this.workspace.database
      .deleteFrom('node_interactions')
      .where('root_id', '=', rootId)
      .execute();

    await this.workspace.database
      .deleteFrom('node_reactions')
      .where('root_id', '=', rootId)
      .execute();

    const deletedNodeIds = deletedNodes.map((node) => node.id);
    for (let i = 0; i < deletedNodeIds.length; i += DELETE_CHUNK_SIZE) {
      const chunk = deletedNodeIds.slice(i, i + DELETE_CHUNK_SIZE);

      await this.workspace.database
        .deleteFrom('node_states')
        .where('id', 'in', chunk)
        .execute();

      await this.workspace.database
        .deleteFrom('node_updates')
        .where('node_id', 'in', chunk)
        .execute();

      await this.workspace.database
        .deleteFrom('node_texts')
        .where('id', 'in', chunk)
        .execute();

      await this.workspace.database
        .deleteFrom('node_counters')
        .where('node_id', 'in', chunk)
        .execute();

      await this.workspace.database
        .deleteFrom('node_references')
        .where('node_id', 'in', chunk)
        .execute();

      await this.workspace.database
        .deleteFrom('documents')
        .where('id', 'in', chunk)
        .execute();

      await this.workspace.database
        .deleteFrom('document_states')
        .where('id', 'in', chunk)
        .execute();

      await this.workspace.database
        .deleteFrom('document_updates')
        .where('document_id', 'in', chunk)
        .execute();

      await this.workspace.database
        .deleteFrom('document_texts')
        .where('id', 'in', chunk)
        .execute();
    }

    await this.clearRootCursors(rootId);

    for (const node of deletedNodes) {
      eventBus.publish({
        type: 'node.deleted',
        workspace: {
          workspaceId: this.workspace.workspaceId,
          userId: this.workspace.userId,
          accountId: this.workspace.accountId,
        },
        node: mapNode(node),
      });
    }
  }

  public async syncServerCollaboration(collaboration: SyncCollaborationData) {
    debug(
      `Applying server collaboration: ${collaboration.nodeId} for workspace ${this.workspace.workspaceId}`
    );

    const upsertedCollaboration = await this.workspace.database
      .insertInto('collaborations')
      .returningAll()
      .values({
        node_id: collaboration.nodeId,
        role: collaboration.role,
        created_at: collaboration.createdAt,
        updated_at: collaboration.updatedAt,
        deleted_at: collaboration.deletedAt,
        revision: collaboration.revision,
      })
      .onConflict((oc) =>
        oc
          .columns(['node_id'])
          .doUpdateSet({
            role: collaboration.role,
            revision: collaboration.revision,
            updated_at: collaboration.updatedAt,
            deleted_at: collaboration.deletedAt,
          })
          .where('revision', '<', collaboration.revision)
      )
      .executeTakeFirst();

    if (!upsertedCollaboration) {
      return;
    }

    if (collaboration.deletedAt) {
      this.collaborations.delete(collaboration.nodeId);

      // Stop root synchronizers first so no in-flight sync writes stale cursors back
      eventBus.publish({
        type: 'collaboration.deleted',
        workspace: {
          workspaceId: this.workspace.workspaceId,
          userId: this.workspace.userId,
          accountId: this.workspace.accountId,
        },
        nodeId: collaboration.nodeId,
      });

      await this.cleanupRevokedRootData(collaboration.nodeId);
    } else {
      this.collaborations.set(collaboration.nodeId, upsertedCollaboration);

      // Self-heal stale cursors if this root was previously revoked & purged locally
      const existingRootNode = await this.workspace.database
        .selectFrom('nodes')
        .select('id')
        .where('id', '=', collaboration.nodeId)
        .executeTakeFirst();

      if (!existingRootNode) {
        await this.clearRootCursors(collaboration.nodeId);
      }

      eventBus.publish({
        type: 'collaboration.created',
        workspace: {
          workspaceId: this.workspace.workspaceId,
          userId: this.workspace.userId,
          accountId: this.workspace.accountId,
        },
        nodeId: collaboration.nodeId,
      });
    }
  }
}
