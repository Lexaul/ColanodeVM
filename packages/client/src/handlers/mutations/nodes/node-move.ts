import { WorkspaceMutationHandlerBase } from '@colanode/client/handlers/mutations/workspace-mutation-handler-base';
import { eventBus } from '@colanode/client/lib/event-bus';
import { parseApiError } from '@colanode/client/lib/ky';
import { mapNode } from '@colanode/client/lib/mappers';
import type { MutationHandler } from '@colanode/client/lib/types';
import {
  MutationError,
  MutationErrorCode,
  type NodeMoveMutationInput,
  type NodeMoveMutationOutput,
} from '@colanode/client/mutations';

export class NodeMoveMutationHandler
  extends WorkspaceMutationHandlerBase
  implements MutationHandler<NodeMoveMutationInput>
{
  async handleMutation(
    input: NodeMoveMutationInput
  ): Promise<NodeMoveMutationOutput> {
    const workspace = this.getWorkspace(input.userId);
    const client = workspace.account.client;

    try {
      const result = await client
        .post(
          `v1/workspaces/${workspace.workspaceId}/nodes/${encodeURIComponent(input.nodeId)}/move`,
          {
            json: { targetParentId: input.targetParentId },
          }
        )
        .json<NodeMoveMutationOutput>();

      if (result.moved) {
        const updatedNodes = await workspace.database
          .transaction()
          .execute(async (trx) => {
            const source = await trx
              .selectFrom('nodes')
              .selectAll()
              .where('id', '=', result.nodeId)
              .executeTakeFirst();

            const out = [];
            if (source) {
              const attrs = JSON.parse(source.attributes) as Record<string, unknown>;
              attrs.parentId = result.newParentId;
              const updatedSource = await trx
                .updateTable('nodes')
                .returningAll()
                .set({
                  attributes: JSON.stringify(attrs),
                  root_id: result.newRootId,
                  updated_at: new Date().toISOString(),
                })
                .where('id', '=', result.nodeId)
                .executeTakeFirst();
              if (updatedSource) {
                out.push(updatedSource);
              }
            }

            if (result.oldRootId !== result.newRootId) {
              const descIds = result.movedIds.filter((id) => id !== result.nodeId);
              if (descIds.length > 0) {
                const updatedDescs = await trx
                  .updateTable('nodes')
                  .returningAll()
                  .set({ root_id: result.newRootId })
                  .where('id', 'in', descIds)
                  .execute();
                out.push(...updatedDescs);
              }
            }

            return out;
          });

        for (const row of updatedNodes) {
          eventBus.publish({
            type: 'node.updated',
            workspace: {
              workspaceId: workspace.workspaceId,
              userId: workspace.userId,
              accountId: workspace.accountId,
            },
            node: mapNode(row),
          });
        }
      }

      return result;
    } catch (error) {
      const apiError = await parseApiError(error);
      throw new MutationError(MutationErrorCode.ApiError, apiError.message);
    }
  }
}
