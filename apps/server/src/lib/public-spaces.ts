import { sql } from 'kysely';

import { UserStatus, type WorkspaceRole } from '@colanode/core';
import { database } from '@colanode/server/data/database';
import { createLogger } from '@colanode/server/lib/logger';
import { updateNode } from '@colanode/server/lib/nodes';

const logger = createLogger('server:lib:public-spaces');

const PUBLIC_SPACE_MEMBER_ROLES: WorkspaceRole[] = [
  'owner',
  'admin',
  'collaborator',
];

export const isEligibleForPublicSpaces = (role: WorkspaceRole): boolean => {
  return PUBLIC_SPACE_MEMBER_ROLES.includes(role);
};

/**
 * Ensures every active non-guest member of the workspace (owner, admin, collaborator)
 * has at least editor access to the given public Space.
 * Guests and 'none' users are strictly excluded.
 */
export const syncPublicSpaceMembers = async ({
  spaceId,
  workspaceId,
  actorId,
}: {
  spaceId: string;
  workspaceId: string;
  actorId: string;
}): Promise<void> => {
  try {
    const members = await database
      .selectFrom('users')
      .select(['id'])
      .where('workspace_id', '=', workspaceId)
      .where('status', '=', UserStatus.Active)
      .where('role', 'in', PUBLIC_SPACE_MEMBER_ROLES)
      .execute();

    if (members.length === 0) {
      return;
    }

    const memberIds = members.map((m) => m.id);
    await updateNode({
      nodeId: spaceId,
      userId: actorId,
      workspaceId,
      updater: (attrs) => {
        if (attrs.type !== 'space' || attrs.visibility !== 'public') {
          return null;
        }

        let changed = false;
        const nextCollaborators = { ...attrs.collaborators };
        for (const memberId of memberIds) {
          if (!(memberId in nextCollaborators)) {
            nextCollaborators[memberId] = 'editor';
            changed = true;
          }
        }

        if (!changed) {
          return null;
        }

        return {
          ...attrs,
          collaborators: nextCollaborators,
        };
      },
    });
  } catch (error) {
    logger.error(
      { error, spaceId, workspaceId },
      'Failed to sync public Space members'
    );
  }
};

/**
 * Adds a newly created/joined non-guest workspace member to all public Spaces in the workspace.
 * Guests are strictly excluded.
 */
export const addMemberToPublicSpaces = async ({
  workspaceId,
  userId,
  role,
  actorId,
}: {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  actorId: string;
}): Promise<void> => {
  if (!isEligibleForPublicSpaces(role)) {
    return;
  }

  try {
    const publicSpaces = await database
      .selectFrom('nodes')
      .select(['id'])
      .where('workspace_id', '=', workspaceId)
      .where('type', '=', 'space')
      .where(sql`attributes->>'visibility'`, '=', 'public')
      .execute();

    for (const space of publicSpaces) {
      await updateNode({
        nodeId: space.id,
        userId: actorId,
        workspaceId,
        updater: (attrs) => {
          if (attrs.type !== 'space' || attrs.visibility !== 'public') {
            return null;
          }
          if (userId in attrs.collaborators) {
            return null;
          }
          return {
            ...attrs,
            collaborators: {
              ...attrs.collaborators,
              [userId]: 'editor',
            },
          };
        },
      });
    }
  } catch (error) {
    logger.error(
      { error, workspaceId, userId },
      'Failed to add member to public Spaces'
    );
  }
};
